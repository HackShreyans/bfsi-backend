import { Injectable, Logger, NotFoundException, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { INCLUDE_IMPORTED, PrismaService } from '../shared/prisma.service';
import { businessDateKey, todayKey } from '../common/business-date';
import { AssetClassName, delinquency } from '../common/loan-risk';

const dayNumber = (key: string) => {
  const [y, m, d] = key.split('-').map(Number);
  return Date.UTC(y, m - 1, d) / 86400000;
};
const CLASSES: AssetClassName[] = ['STANDARD', 'SMA_0', 'SMA_1', 'SMA_2', 'NPA'];

/**
 * Daily overdue / NPA classification. Runs shortly after start-up and then every hour
 * (idempotent: re-running the same day gives the same result), so a missed run is
 * caught up automatically.
 */
@Injectable()
export class LoanRiskService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(LoanRiskService.name);
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(private readonly prisma: PrismaService) {}

  onModuleInit() {
    if (process.env.LOAN_RISK_JOB === 'off') return;
    setTimeout(() => this.safeRun(), 5_000);
    this.timer = setInterval(() => this.safeRun(), 60 * 60 * 1000);
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  private async safeRun() {
    try {
      const result = await this.classifyAll();
      this.logger.log(`Loan classification: ${JSON.stringify(result)}`);
    } catch (error) {
      this.logger.error(`Loan classification failed: ${(error as Error).message}`);
    }
  }

  async classifyAll() {
    if (this.running) return { skipped: true };
    this.running = true;
    try {
      const loans = await this.prisma.loanAccount.findMany({
        where: { OR: [{ status: 'ACTIVE' }, { assetClass: { not: 'STANDARD' } }] },
        select: {
          id: true, accountNo: true, status: true, totalReceivable: true, dailyInstallment: true, totalDays: true, startDate: true,
          dpd: true, assetClass: true, npaSince: true,
          shopOwner: { select: { fullName: true, shopName: true, manager: { select: { userId: true } } } },
        },
      });
      const sums = loans.length
        ? await this.prisma.moneyTransaction.groupBy({
            by: ['loanAccountId'],
            where: { type: 'RECEIVE', status: 'COMPLETED', isGap: false, loanAccountId: { in: loans.map((loan) => loan.id) }, ...INCLUDE_IMPORTED },
            _sum: { amount: true, latePaymentCharge: true },
          })
        : [];
      const today = dayNumber(todayKey());
      const now = new Date();
      const counts: Record<string, number> = Object.fromEntries(CLASSES.map((name) => [name, 0]));
      let newNpa = 0;
      for (const loan of loans) {
        const row = sums.find((item) => item.loanAccountId === loan.id);
        // Late charges are extra and do not repay installments.
        const paid = Number(row?._sum.amount || 0);
        const result = delinquency({
          receivable: Number(loan.totalReceivable || 0),
          daily: Number(loan.dailyInstallment || 0),
          totalDays: loan.totalDays,
          startDay: dayNumber(businessDateKey(loan.startDate)),
          today,
          paid,
          active: loan.status === 'ACTIVE',
        });
        counts[result.assetClass] += 1;
        const becameNpa = result.assetClass === 'NPA' && loan.assetClass !== 'NPA';
        await this.prisma.loanAccount.update({
          where: { id: loan.id },
          data: {
            dpd: result.dpd,
            overdueAmount: result.overdueAmount.toFixed(2),
            assetClass: result.assetClass,
            npaSince: result.assetClass === 'NPA' ? loan.npaSince ?? now : null,
            classifiedAt: now,
          },
        });
        if (becameNpa) {
          newNpa += 1;
          const managerUserId = loan.shopOwner.manager?.userId;
          if (managerUserId) {
            await this.prisma.notification.create({
              data: {
                userId: managerUserId,
                title: 'Loan became NPA',
                message: `${loan.accountNo} · ${loan.shopOwner.shopName} is ${result.dpd} days past due (₹${result.overdueAmount.toFixed(2)} overdue).`,
                meta: { loanAccountId: loan.id, dpd: result.dpd },
              },
            });
          }
          await this.prisma.auditLog.create({
            data: { action: 'LOAN_CLASSIFIED_NPA', resource: 'LoanAccount', detail: `${loan.accountNo} NPA at ${result.dpd} DPD, overdue ₹${result.overdueAmount.toFixed(2)}` },
          });
        }
      }
      return { loans: loans.length, ...counts, newNpa, ranAt: now.toISOString() };
    } finally {
      this.running = false;
    }
  }

  /** Portfolio-at-risk summary by asset class (manager sees own loans only). */
  async summary(user: any) {
    const role = String(user?.role?.name || user?.role || '');
    let managerId: number | undefined;
    if (role === 'MANAGER') {
      const manager = await this.prisma.manager.findUnique({ where: { userId: user.id }, select: { id: true } });
      if (!manager) throw new NotFoundException('Manager profile not found.');
      managerId = manager.id;
    }
    const groups = await this.prisma.loanAccount.groupBy({
      by: ['assetClass'],
      where: { status: 'ACTIVE', ...(managerId ? { shopOwner: { managerId } } : {}) },
      _count: { _all: true },
      _sum: { overdueAmount: true, totalReceivable: true },
    });
    const last = await this.prisma.loanAccount.findFirst({ where: { classifiedAt: { not: null } }, orderBy: { classifiedAt: 'desc' }, select: { classifiedAt: true } });
    return {
      classes: CLASSES.map((name) => {
        const row = groups.find((item) => item.assetClass === name);
        return { assetClass: name, loans: row?._count._all || 0, overdueAmount: Number(row?._sum.overdueAmount || 0) };
      }),
      lastClassifiedAt: last?.classifiedAt ?? null,
    };
  }
}
