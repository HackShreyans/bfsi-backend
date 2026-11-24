import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { CashMovementType, Prisma } from '@prisma/client';
import { PrismaService } from '../shared/prisma.service';
import { BackupsService } from '../backups/backups.service';
import { CreateDayCloseDto } from './dto/create-day-close.dto';
import { SubmitDayCloseDto } from './dto/submit-day-close.dto';
import { AccountingLedgerService } from '../accounting-ledger/accounting-ledger.service';
import { businessDateKey, assertNotFutureDate, startOfBusinessDay } from '../common/business-date';

@Injectable()
export class DayCloseService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly backupsService: BackupsService,
    private readonly accountingLedgerService: AccountingLedgerService,
  ) {}

  private money(value: number | Prisma.Decimal | null | undefined) {
    return Number(value || 0).toFixed(2);
  }

  private dayRange(input: string) {
    const start = new Date(input);
    if (Number.isNaN(start.getTime())) throw new BadRequestException('Valid close date is required.');
    start.setHours(0, 0, 0, 0);
    const end = new Date(start);
    end.setHours(23, 59, 59, 999);
    return { start, end };
  }

  private async notifyAdmins(title: string, message: string, meta?: Record<string, unknown>) {
    const admins = await this.prisma.user.findMany({
      where: { isActive: true, role: { name: { in: ['ADMIN', 'SUPER_ADMIN'] } } },
      select: { id: true },
    });
    if (!admins.length) return;
    await this.prisma.notification.createMany({
      data: admins.map((admin) => ({ userId: admin.id, title, message, meta: meta as Prisma.InputJsonValue })),
    });
  }

  create(dto: CreateDayCloseDto) {
    return this.prisma.dayClose.create({
      data: { ...dto, closeDate: new Date(dto.closeDate) },
      include: { manager: { include: { user: true } }, branch: true, market: true },
    });
  }

  private async ownManager(user: any) {
    const manager = await this.prisma.manager.findUnique({ where: { userId: user?.id }, select: { id: true, branchId: true } });
    if (!manager) throw new NotFoundException('Manager profile not found.');
    return manager;
  }

  async createForUser(dto: CreateDayCloseDto, user: any) {
    const manager = await this.ownManager(user);
    return this.create({ ...dto, managerId: manager.id, branchId: manager.branchId });
  }

  list(filters?: { managerId?: string; branchId?: string; marketId?: string; startDate?: string; endDate?: string }) {
    const where: Prisma.DayCloseWhereInput = {};
    if (filters?.managerId) where.managerId = Number(filters.managerId);
    if (filters?.branchId) where.branchId = Number(filters.branchId);
    if (filters?.marketId) where.marketId = Number(filters.marketId);
    if (filters?.startDate || filters?.endDate) {
      const endDate = filters.endDate ? new Date(filters.endDate) : undefined;
      endDate?.setHours(23, 59, 59, 999);
      where.closeDate = {
        ...(filters.startDate ? { gte: startOfBusinessDay(filters.startDate) } : {}),
        ...(endDate ? { lte: endDate } : {}),
      };
    }

    return this.prisma.dayClose.findMany({
      where,
      orderBy: { closeDate: 'desc' },
      include: { manager: { include: { user: true } }, branch: true, market: true },
    });
  }

  async listForUser(filters: { managerId?: string; branchId?: string; marketId?: string; startDate?: string; endDate?: string }, user: any) {
    if (user?.role !== 'MANAGER') return this.list(filters);
    const manager = await this.ownManager(user);
    return this.list({ ...filters, managerId: String(manager.id), branchId: String(manager.branchId) });
  }

  async submitDailyForUser(dto: SubmitDayCloseDto, user: any) {
    const manager = await this.ownManager(user);
    return this.submitDaily({ ...dto, managerId: manager.id, branchId: manager.branchId });
  }

  async submitDaily(dto: SubmitDayCloseDto) {
    assertNotFutureDate(dto.closeDate, 'Close date');
    const { start, end } = this.dayRange(dto.closeDate);
    const manager = await this.prisma.manager.findUnique({
      where: { id: dto.managerId },
      include: { branch: true, user: true },
    });

    if (!manager) throw new NotFoundException('Manager not found.');
    if (manager.branchId !== dto.branchId) throw new BadRequestException('Manager is not assigned to this branch.');

    if (dto.marketId) {
      const market = await this.prisma.market.findFirst({ where: { id: dto.marketId, branchId: dto.branchId } });
      if (!market) throw new BadRequestException('Market does not belong to this branch.');
    }

    const transactionScope: Prisma.MoneyTransactionWhereInput = {
      managerId: dto.managerId,
      ...(dto.marketId ? { marketId: dto.marketId } : {}),
      entryDate: { gte: start, lte: end },
    };

    const expenseScope: Prisma.DailyExpenseWhereInput = {
      managerId: dto.managerId,
      ...(dto.marketId ? { marketId: dto.marketId } : {}),
      expenseDate: { gte: start, lte: end },
    };

    const priorTransactionScope: Prisma.MoneyTransactionWhereInput = {
      managerId: dto.managerId,
      ...(dto.marketId ? { marketId: dto.marketId } : {}),
      entryDate: { lt: start },
    };
    const priorExpenseScope: Prisma.DailyExpenseWhereInput = {
      managerId: dto.managerId,
      ...(dto.marketId ? { marketId: dto.marketId } : {}),
      expenseDate: { lt: start },
    };
    const movementScope: Prisma.CashMovementWhereInput = {
      managerId: dto.managerId,
      ...(dto.marketId ? { marketId: dto.marketId } : {}),
      movementDate: { gte: start, lte: end },
    };
    const priorMovementScope: Prisma.CashMovementWhereInput = {
      managerId: dto.managerId,
      ...(dto.marketId ? { marketId: dto.marketId } : {}),
      movementDate: { lt: start },
    };

    const [sent, received, expenses, entries, pendingAgentEntries, pendingHandovers, snapshotEntries, snapshotExpenses, movements, priorSent, priorReceived, priorExpenses, priorMovements, existingClose] = await Promise.all([
      this.prisma.moneyTransaction.aggregate({ where: { ...transactionScope, type: 'SEND', status: { not: 'CANCELLED' } }, _sum: { amount: true } }),
      this.prisma.moneyTransaction.aggregate({ where: { ...transactionScope, type: 'RECEIVE', isGap: false, status: 'COMPLETED' }, _sum: { amount: true, latePaymentCharge: true } }),
      this.prisma.dailyExpense.aggregate({ where: expenseScope, _sum: { amount: true } }),
      this.prisma.moneyTransaction.count({ where: transactionScope }),
      this.prisma.moneyTransaction.count({ where: { ...transactionScope, type: 'RECEIVE', agentId: { not: null }, status: 'PENDING' } }),
      this.prisma.agentCashHandover.count({
        where: {
          managerId: dto.managerId,
          ...(dto.marketId ? { marketId: dto.marketId } : {}),
          handoverDate: { gte: start, lte: end },
          status: 'SUBMITTED',
        },
      }),
      this.prisma.moneyTransaction.findMany({
        where: transactionScope,
        include: { shopOwner: true, loanAccount: true, manager: { include: { user: true } }, agent: { include: { user: true } }, market: true },
        orderBy: { createdAt: 'asc' },
      }),
      this.prisma.dailyExpense.findMany({
        where: expenseScope,
        include: { manager: { include: { user: true } }, branch: true, market: true },
        orderBy: { createdAt: 'asc' },
      }),
      this.prisma.cashMovement.findMany({ where: movementScope, orderBy: { createdAt: 'asc' } }),
      this.prisma.moneyTransaction.aggregate({ where: { ...priorTransactionScope, type: 'SEND', status: { not: 'CANCELLED' } }, _sum: { amount: true } }),
      this.prisma.moneyTransaction.aggregate({ where: { ...priorTransactionScope, type: 'RECEIVE', isGap: false, status: 'COMPLETED' }, _sum: { amount: true, latePaymentCharge: true } }),
      this.prisma.dailyExpense.aggregate({ where: priorExpenseScope, _sum: { amount: true } }),
      this.prisma.cashMovement.findMany({ where: priorMovementScope }),
      this.prisma.dayClose.findFirst({
        where: {
          managerId: dto.managerId,
          ...(dto.marketId ? { marketId: dto.marketId } : { marketId: null }),
          closeDate: { gte: start, lte: end },
        },
      }),
    ]);

    if (!entries && !snapshotExpenses.length && !movements.length) throw new BadRequestException('No entries, expenses, or cash movements found for this day.');
    if (pendingAgentEntries) throw new BadRequestException(`Verify ${pendingAgentEntries} pending agent collection${pendingAgentEntries === 1 ? '' : 's'} before day close.`);
    if (pendingHandovers) throw new BadRequestException(`Verify or reject ${pendingHandovers} pending agent cash handover${pendingHandovers === 1 ? '' : 's'} before final day close.`);
    // Every agent who collected cash today must have a verified handover that matches it exactly.
    const agentCash = await this.prisma.moneyTransaction.groupBy({
      by: ['agentId'],
      where: { ...transactionScope, type: 'RECEIVE', isGap: false, agentId: { not: null }, status: { in: ['PENDING', 'COMPLETED'] } },
      _sum: { amount: true, latePaymentCharge: true },
    });
    const unmatched: string[] = [];
    for (const row of agentCash) {
      const collectedCash = Math.round((Number(row._sum.amount || 0) + Number(row._sum.latePaymentCharge || 0)) * 100) / 100;
      if (collectedCash <= 0) continue;
      const handover = await this.prisma.agentCashHandover.findFirst({
        where: { agentId: row.agentId!, handoverDate: { gte: start, lte: end } },
        include: { agent: { include: { user: true } } },
      });
      const agentName = handover?.agent.user.fullName || (await this.prisma.agent.findUnique({ where: { id: row.agentId! }, include: { user: true } }))?.user.fullName || `Agent ${row.agentId}`;
      if (!handover || handover.status !== 'VERIFIED') {
        unmatched.push(`${agentName}: collected ${this.money(collectedCash)}, handover ${handover ? handover.status.toLowerCase() : 'not submitted'}`);
      } else if (Math.abs(Number(handover.verifiedAmount || 0) - collectedCash) > 0.005) {
        unmatched.push(`${agentName}: collected ${this.money(collectedCash)}, verified cash ${this.money(Number(handover.verifiedAmount || 0))}`);
      }
    }
    if (unmatched.length) throw new BadRequestException(`Agent cash does not match collections. ${unmatched.join('; ')}.`);
    if (existingClose?.status === 'APPROVED') throw new BadRequestException('This day close is already approved by admin.');

    const movementNet = (items: Array<{ type: CashMovementType; amount: Prisma.Decimal }>) => items.reduce(
      (sum, item) => sum + (['BANK_WITHDRAWAL', 'CASH_ADJUSTMENT_IN'].includes(item.type) ? Number(item.amount) : -Number(item.amount)), 0,
    );
    const openingCash = Number(manager.openingCash || 0)
      - Number(priorSent._sum.amount || 0)
      + Number(priorReceived._sum.amount || 0)
      + Number(priorReceived._sum.latePaymentCharge || 0)
      - Number(priorExpenses._sum.amount || 0)
      + movementNet(priorMovements);
    const sentAmount = Number(sent._sum.amount || 0);
    const receivedAmount = Number(received._sum.amount || 0) + Number(received._sum.latePaymentCharge || 0);
    const expenseAmount = Number(expenses._sum.amount || 0);
    const cashMovementAmount = movementNet(movements);
    const handoverAmount = openingCash - sentAmount + receivedAmount - expenseAmount + cashMovementAmount;
    const data = {
      managerId: dto.managerId,
      branchId: dto.branchId,
      marketId: dto.marketId,
      closeDate: start,
      openingCash: this.money(openingCash),
      sentAmount: this.money(sentAmount),
      receivedAmount: this.money(receivedAmount),
      expenseAmount: this.money(expenseAmount),
      cashMovementAmount: this.money(cashMovementAmount),
      handoverAmount: this.money(handoverAmount),
      notes: dto.notes,
      status: 'SUBMITTED' as const,
    };

    await this.backupsService.createDayCloseSnapshot(`Before day close ${businessDateKey(start)} - manager ${manager.user.fullName}`, {
      submittedAt: new Date().toISOString(),
      input: dto,
      existingClose,
      manager,
      totals: { openingCash, sentAmount, receivedAmount, expenseAmount, cashMovementAmount, handoverAmount, entries, pendingAgentEntries, pendingHandovers, expenses: snapshotExpenses.length, movements: movements.length },
      entries: snapshotEntries,
      expenses: snapshotExpenses,
      cashMovements: movements,
    }, manager.userId);

    if (existingClose) {
      const updated = await this.prisma.dayClose.update({
        where: { id: existingClose.id },
        data,
        include: { manager: { include: { user: true } }, branch: true, market: true },
      });
      await this.prisma.auditLog.create({
        data: {
          userId: manager.userId,
          action: 'DAY_CLOSE_RESUBMITTED',
          resource: 'DayClose',
          detail: `Resubmitted day close ${updated.id} for ${businessDateKey(start)}`,
        },
      });
      await this.notifyAdmins(
        'Day close resubmitted',
        `${manager.user.fullName} resubmitted day close for ${businessDateKey(start)}.`,
        { dayCloseId: updated.id, managerId: manager.id, branchId: manager.branchId },
      );
      await this.accountingLedgerService.postDayClose(updated.id);
      return updated;
    }

    const close = await this.prisma.dayClose.create({
      data,
      include: { manager: { include: { user: true } }, branch: true, market: true },
    });
    await this.prisma.auditLog.create({
      data: {
        userId: manager.userId,
        action: 'DAY_CLOSE_SUBMITTED',
        resource: 'DayClose',
        detail: `Submitted day close ${close.id} for ${businessDateKey(start)}`,
      },
    });
    await this.notifyAdmins(
      'Day close submitted',
      `${manager.user.fullName} submitted day close for ${businessDateKey(start)}.`,
      { dayCloseId: close.id, managerId: manager.id, branchId: manager.branchId },
    );
    await this.accountingLedgerService.postDayClose(close.id);
    return close;
  }

  submit(id: number) {
    return this.prisma.dayClose.update({ where: { id }, data: { status: 'SUBMITTED' } });
  }

  async submitForUser(id: number, user: any) {
    const manager = await this.ownManager(user);
    const close = await this.prisma.dayClose.findFirst({ where: { id, managerId: manager.id, branchId: manager.branchId } });
    if (!close) throw new NotFoundException('Day close not found under this manager.');
    return this.submit(id);
  }

  async approve(id: number) {
    const close = await this.prisma.dayClose.update({
      where: { id },
      data: { status: 'APPROVED' },
      include: { manager: { include: { user: true } }, branch: true, market: true },
    });
    await this.prisma.auditLog.create({
      data: {
        action: 'DAY_CLOSE_APPROVED',
        resource: 'DayClose',
        detail: `Approved day close ${close.id} for ${businessDateKey(close.closeDate)}`,
      },
    });
    await this.prisma.notification.create({
      data: {
        userId: close.manager.userId,
        title: 'Day close approved',
        message: `Your day close for ${businessDateKey(close.closeDate)} was approved.`,
        meta: { dayCloseId: close.id, branchId: close.branchId },
      },
    });
    await this.accountingLedgerService.postDayClose(close.id);
    return close;
  }
}
