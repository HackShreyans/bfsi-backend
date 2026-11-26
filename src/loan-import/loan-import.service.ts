import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../shared/prisma.service';
import { normalizeKyc } from '../common/kyc';
import { assertKycUniqueInAdminScope } from '../common/kyc-scope';
import { inputDateKey, todayKey } from '../common/business-date';
import { nextSequence } from '../common/sequence';
import { loadLoanStats } from '../common/loan-stats';
import { planOpeningBalance } from '../common/opening-balance';
import { ImportLoanDto } from './dto/import-loan.dto';

const money = (value: number) => Number(value || 0).toFixed(2);
const dateOnly = (key: string) => new Date(`${key}T00:00:00.000Z`);

/**
 * Adds loans that were already running before the app (opening balances).
 * The history is stored as verified, opening-balance entries (isImported): they count
 * for the loan's repayment, stats and score, but never for cash, day closes,
 * handovers or vouchers.
 */
@Injectable()
export class LoanImportService {
  constructor(private readonly prisma: PrismaService) {}

  private dailyOf(dto: ImportLoanDto) {
    // Same default as the disbursement form: total repayable ÷ days, 2 decimals.
    return dto.dailyInstallment ?? Number((dto.totalReceivable / dto.totalDays).toFixed(2));
  }

  plan(dto: ImportLoanDto) {
    return planOpeningBalance({
      startDate: inputDateKey(dto.startDate),
      today: todayKey(),
      principal: dto.principal,
      totalReceivable: dto.totalReceivable,
      totalDays: dto.totalDays,
      dailyInstallment: this.dailyOf(dto),
      collectedAmount: dto.collectedAmount,
      gapDays: dto.gapDays,
    });
  }

  preview(dto: ImportLoanDto) {
    const plan = this.plan(dto);
    return { ...plan, dailyInstallment: this.dailyOf(dto) };
  }

  /** Which manager owns the loan, and is the market inside that manager's branch? */
  private async resolveManager(dto: ImportLoanDto, user: any) {
    const role = String(user?.role?.name || user?.role || '');
    const market = await this.prisma.market.findUnique({ where: { id: dto.marketId }, select: { id: true, branchId: true, isActive: true } });
    if (!market || !market.isActive) throw new NotFoundException('Market not found.');
    if (role === 'MANAGER') {
      const manager = await this.prisma.manager.findFirst({ where: { userId: user.id }, select: { id: true, branchId: true } });
      if (!manager) throw new NotFoundException('Manager profile not found.');
      if (manager.branchId !== market.branchId) throw new ForbiddenException('This market is not in your branch.');
      return { managerId: manager.id, market };
    }
    if (!dto.managerId) throw new BadRequestException('Choose the manager who will handle this loan.');
    const manager = await this.prisma.manager.findUnique({ where: { id: dto.managerId }, select: { id: true, branchId: true } });
    if (!manager) throw new NotFoundException('Manager not found.');
    if (manager.branchId !== market.branchId) throw new BadRequestException('The manager must belong to the same branch as the market.');
    return { managerId: manager.id, market };
  }

  async importLoan(input: ImportLoanDto, user: any) {
    const dto = normalizeKyc(input);
    const plan = this.plan(dto);
    if (plan.errors.length) throw new BadRequestException(plan.errors.join(' '));
    const { managerId, market } = await this.resolveManager(dto, user);
    const startKey = inputDateKey(dto.startDate);
    const daily = this.dailyOf(dto);

    // Customer: existing (same branch, no active loan) or new (KYC rules as for disbursement)
    let existing: { id: number; fullName: string; shopName: string } | null = null;
    if (dto.existingCustomerId) {
      const owner = await this.prisma.shopOwner.findUnique({ where: { id: dto.existingCustomerId }, include: { market: true, loanAccounts: { where: { status: 'ACTIVE' }, select: { id: true } } } });
      if (!owner) throw new NotFoundException('Customer not found.');
      if (owner.market.branchId !== market.branchId) throw new BadRequestException('This customer belongs to another branch.');
      if (owner.loanAccounts.length) throw new BadRequestException('This customer already has an active loan.');
      if (owner.kycStatus !== 'VERIFIED') throw new BadRequestException('Verify this customer\'s KYC first.');
      existing = owner;
    } else {
      if (!dto.fullName?.trim()) throw new BadRequestException('Customer name is required.');
      if (!dto.aadhaarNo && !dto.panNo && !dto.ckycNumber) throw new BadRequestException('Add at least one KYC identifier (Aadhaar, PAN or CKYC).');
      await assertKycUniqueInAdminScope(this.prisma, dto, market.id);
    }

    const fees = Number(dto.processingFee || 0) + Number(dto.otherCharges || 0);
    const now = new Date();
    const result = await this.prisma.$transaction(async (tx) => {
      const owner = existing ?? await tx.shopOwner.create({
        data: {
          customerCode: `CUST-${String((await nextSequence(tx, 'CUST', async () => 1000))).padStart(6, '0')}`,
          fullName: dto.fullName!.trim(),
          shopName: (dto.shopName || dto.fullName)!.trim(),
          phone: dto.phone?.trim() || null,
          address: dto.address?.trim() || null,
          aadhaarNo: dto.aadhaarNo || null,
          panNo: dto.panNo || null,
          ckycNumber: dto.ckycNumber || null,
          kycStatus: 'VERIFIED',
          kycVerifiedAt: now,
          consentAt: now,
          riskCategory: dto.riskCategory || 'MEDIUM',
          marketId: market.id,
          managerId,
        },
      });
      const loanNo = await nextSequence(tx, `LN-${owner.id}`, async () => 1000 + (await tx.loanAccount.count({ where: { shopOwnerId: owner.id } })));
      const loan = await tx.loanAccount.create({
        data: {
          accountNo: `LN-${owner.id}-${String(loanNo).padStart(4, '0')}`,
          shopOwnerId: owner.id,
          principalAmount: money(dto.principal),
          totalReceivable: money(dto.totalReceivable),
          dailyInstallment: money(daily),
          totalDays: dto.totalDays,
          startDate: dateOnly(startKey),
          maturityDate: dateOnly(plan.maturityDate),
          processingFee: money(dto.processingFee || 0),
          otherCharges: money(dto.otherCharges || 0),
          netDisbursedAmount: money(Math.max(0, dto.principal - fees)),
          notes: [dto.notes, 'Existing loan added (opening balance)'].filter(Boolean).join(' · '),
          importedAt: now,
        },
      });
      const number = async () => `OB-${String(await nextSequence(tx, 'OB', async () => 1000)).padStart(4, '0')}`;
      const base = { shopOwnerId: owner.id, loanAccountId: loan.id, managerId, marketId: market.id, paymentMode: 'CASH' as const, status: 'COMPLETED' as const, isImported: true };
      await tx.moneyTransaction.create({
        data: { ...base, transactionNo: await number(), type: 'SEND', amount: money(dto.principal), entryDate: dateOnly(startKey), purpose: 'Opening balance: loan given before the app' },
      });
      for (const entry of plan.paidEntries) {
        await tx.moneyTransaction.create({
          data: { ...base, transactionNo: await number(), type: 'RECEIVE', amount: money(entry.amount), entryDate: dateOnly(entry.date), collectionDay: entry.day, isGap: false, purpose: 'Opening balance: collected before the app' },
        });
      }
      for (const entry of plan.gapEntries) {
        await tx.moneyTransaction.create({
          data: { ...base, transactionNo: await number(), type: 'RECEIVE', amount: money(0), entryDate: dateOnly(entry.date), collectionDay: entry.day, isGap: true, purpose: 'Opening balance: gap before the app', notes: 'Gap day recorded when the existing loan was added' },
        });
      }
      await tx.auditLog.create({
        data: {
          userId: user.id,
          action: 'LOAN_IMPORTED',
          resource: 'LoanAccount',
          detail: `Existing loan ${loan.accountNo} added for ${owner.fullName}: started ${startKey}, ${dto.totalDays} days, given ${money(dto.principal)}, repayable ${money(dto.totalReceivable)}, collected ${money(dto.collectedAmount)} in ${plan.paidEntries.length} days, ${plan.gapEntries.length} gap days.`,
        },
      });
      return { owner, loan };
    }, { timeout: 30_000 });

    const stats = (await loadLoanStats(this.prisma, [result.loan])).get(result.loan.id);
    return {
      customer: { id: result.owner.id, fullName: result.owner.fullName, shopName: result.owner.shopName },
      loan: { ...result.loan, stats },
      paidDays: plan.paidEntries.length,
      gapDays: plan.gapEntries.length,
      notRecordedDays: plan.notRecordedDays,
    };
  }
}
