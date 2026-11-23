import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { AccountingSourceType, CashMovementType, Prisma } from '@prisma/client';
import { PrismaService } from '../shared/prisma.service';
import { businessDateKey, assertNotFutureDate, startOfBusinessDay } from '../common/business-date';

type LedgerFilters = {
  branchId?: string;
  managerId?: string;
  marketId?: string;
  startDate?: string;
  endDate?: string;
  sourceType?: AccountingSourceType;
};

@Injectable()
export class AccountingLedgerService {
  constructor(private readonly prisma: PrismaService) {}

  private money(value: number) {
    return Number(value || 0).toFixed(2);
  }

  private dateKey(value: Date) {
    return businessDateKey(value).replace(/-/g, '');
  }

  private async ownManager(user: any) {
    const manager = await this.prisma.manager.findUnique({ where: { userId: user?.id }, select: { id: true, branchId: true } });
    if (!manager) throw new NotFoundException('Manager profile not found.');
    return manager;
  }

  private async ensureDayOpen(managerId: number, date: string | Date, marketId?: number | null) {
    const start = new Date(date);
    start.setHours(0, 0, 0, 0);
    const end = new Date(start);
    end.setHours(23, 59, 59, 999);
    const close = await this.prisma.dayClose.findFirst({
      where: { managerId, OR: marketId ? [{ marketId }, { marketId: null }] : [{ marketId: null }], closeDate: { gte: start, lte: end }, status: { in: ['SUBMITTED', 'APPROVED'] } },
    });
    if (close) throw new BadRequestException('This day is closed. Treasury movements are read-only.');
  }

  async createCashMovement(body: { type: CashMovementType; amount: number; movementDate: string; marketId?: number; reference?: string; notes?: string }, user: any) {
    assertNotFutureDate(body.movementDate, 'Movement date');
    const manager = await this.ownManager(user);
    if (!Number.isFinite(Number(body.amount)) || Number(body.amount) <= 0) throw new BadRequestException('Movement amount must be greater than zero.');
    if (body.marketId) {
      const market = await this.prisma.market.findFirst({ where: { id: body.marketId, branchId: manager.branchId, isActive: true } });
      if (!market) throw new BadRequestException('Market is outside your branch.');
    }
    await this.ensureDayOpen(manager.id, body.movementDate, body.marketId);
    return this.prisma.cashMovement.create({
      data: {
        movementNo: `CM-${Date.now()}-${manager.id}`,
        type: body.type,
        amount: this.money(body.amount),
        movementDate: new Date(body.movementDate),
        managerId: manager.id,
        branchId: manager.branchId,
        marketId: body.marketId,
        reference: body.reference,
        notes: body.notes,
      },
      include: { manager: { include: { user: true } }, branch: true, market: true },
    });
  }

  async listCashMovements(filters: LedgerFilters, user: any) {
    const role = user?.role?.name || user?.role;
    const where: Prisma.CashMovementWhereInput = {};
    if (filters.branchId) where.branchId = Number(filters.branchId);
    if (filters.managerId) where.managerId = Number(filters.managerId);
    if (filters.marketId) where.marketId = Number(filters.marketId);
    if (filters.startDate || filters.endDate) {
      const end = filters.endDate ? new Date(filters.endDate) : undefined;
      end?.setHours(23, 59, 59, 999);
      where.movementDate = { ...(filters.startDate ? { gte: startOfBusinessDay(filters.startDate) } : {}), ...(end ? { lte: end } : {}) };
    }
    if (role === 'MANAGER') {
      const manager = await this.ownManager(user);
      where.managerId = manager.id;
      where.branchId = manager.branchId;
    }
    const records = await this.prisma.cashMovement.findMany({ where, orderBy: { movementDate: 'desc' }, include: { manager: { include: { user: true } }, branch: true, market: true } });
    if (role === 'MANAGER') return records;
    const closes = await this.prisma.dayClose.findMany({ where: { status: { in: ['SUBMITTED', 'APPROVED'] } }, select: { managerId: true, marketId: true, closeDate: true } });
    return records.filter((record) => closes.some((close) => close.managerId === record.managerId && (!close.marketId || close.marketId === record.marketId) && businessDateKey(close.closeDate) === businessDateKey(record.movementDate)));
  }

  async removeCashMovement(id: number, user: any) {
    const manager = await this.ownManager(user);
    const movement = await this.prisma.cashMovement.findFirst({ where: { id, managerId: manager.id, branchId: manager.branchId } });
    if (!movement) throw new NotFoundException('Treasury movement not found under this manager.');
    await this.ensureDayOpen(manager.id, movement.movementDate, movement.marketId);
    return this.prisma.cashMovement.delete({ where: { id } });
  }

  /**
   * Posts an adjusting voucher when an admin approves a correction to an entry on a
   * closed day. Original vouchers are immutable; only the difference is booked.
   */
  async postCorrection(params: { dayCloseId: number; transactionId: number; editRequestId: number; previousAmount: number; previousLateCharge: number; previousIsGap: boolean }) {
    const [close, entry] = await Promise.all([
      this.prisma.dayClose.findUnique({ where: { id: params.dayCloseId } }),
      this.prisma.moneyTransaction.findUnique({ where: { id: params.transactionId }, include: { shopOwner: true } }),
    ]);
    if (!close || !entry) return null;
    const isReceive = entry.type === 'RECEIVE';
    const previousAmount = params.previousIsGap ? 0 : params.previousAmount;
    const currentAmount = entry.isGap || (isReceive && entry.status !== 'COMPLETED') ? 0 : Number(entry.amount || 0);
    const amountDiff = Math.round((currentAmount - previousAmount) * 100) / 100;
    const lateDiff = isReceive ? Math.round((Number(entry.latePaymentCharge || 0) - (params.previousIsGap ? 0 : params.previousLateCharge)) * 100) / 100 : 0;
    if (!amountDiff && !lateDiff) return null;

    const party = `${entry.shopOwner.customerCode} · ${entry.shopOwner.shopName}`;
    const memo = `${entry.transactionNo} correction #${params.editRequestId}`;
    // value > 0 goes on the account's normal side, value < 0 on the opposite side.
    const line = (accountCode: string, accountName: string, value: number, normal: 'debit' | 'credit') => {
      const onNormal = value > 0;
      const amount = Math.abs(value);
      const debit = (normal === 'debit') === onNormal ? amount : 0;
      const credit = debit ? 0 : amount;
      return { accountCode, accountName, debit: this.money(debit), credit: this.money(credit), party, memo };
    };
    const lines = (isReceive
      ? [
          line('1000', 'Cash on Hand', amountDiff + lateDiff, 'debit'),
          line('1200', 'Loan Receivable', amountDiff, 'credit'),
          line('4100', 'Late Fee Income', lateDiff, 'credit'),
        ]
      : [
          line('1200', 'Loan Receivable', amountDiff, 'debit'),
          line('1000', 'Cash on Hand', amountDiff, 'credit'),
        ]).filter((item) => Number(item.debit) || Number(item.credit));
    const total = lines.reduce((sum, item) => sum + Number(item.debit), 0);

    return this.prisma.accountingVoucher.upsert({
      where: { dayCloseId_sourceType_sourceId: { dayCloseId: close.id, sourceType: AccountingSourceType.ADJUSTMENT, sourceId: params.editRequestId } },
      update: {},
      create: {
        voucherNo: `JV-${this.dateKey(close.closeDate)}-${close.managerId}-A-${params.editRequestId}`,
        businessDate: close.closeDate,
        sourceType: AccountingSourceType.ADJUSTMENT,
        sourceId: params.editRequestId,
        description: `Approved correction of ${entry.transactionNo} for ${party}`,
        managerId: close.managerId,
        branchId: close.branchId,
        marketId: entry.marketId,
        dayCloseId: close.id,
        totalDebit: this.money(total),
        totalCredit: this.money(total),
        lines: { create: lines },
      },
    });
  }

  async postDayClose(dayCloseId: number) {
    const close = await this.prisma.dayClose.findUnique({
      where: { id: dayCloseId },
      include: { manager: { include: { user: true } }, branch: true, market: true },
    });
    if (!close) throw new NotFoundException('Day close not found.');

    const start = new Date(close.closeDate);
    start.setHours(0, 0, 0, 0);
    const end = new Date(start);
    end.setHours(23, 59, 59, 999);
    const marketScope = close.marketId ? { marketId: close.marketId } : {};
    const [transactions, expenses, handovers, cashMovements] = await Promise.all([
      this.prisma.moneyTransaction.findMany({
        where: {
          managerId: close.managerId,
          ...marketScope,
          entryDate: { gte: start, lte: end },
          OR: [
            { type: 'SEND', status: { not: 'CANCELLED' } },
            { type: 'RECEIVE', status: 'COMPLETED', isGap: false },
          ],
        },
        include: { shopOwner: true, market: true, agent: { include: { user: true } } },
      }),
      this.prisma.dailyExpense.findMany({
        where: { managerId: close.managerId, ...marketScope, expenseDate: { gte: start, lte: end } },
        include: { market: true },
      }),
      this.prisma.agentCashHandover.findMany({
        where: { managerId: close.managerId, ...marketScope, handoverDate: { gte: start, lte: end }, status: 'VERIFIED' },
        include: { agent: { include: { user: true } }, market: true },
      }),
      this.prisma.cashMovement.findMany({ where: { managerId: close.managerId, ...marketScope, movementDate: { gte: start, lte: end } }, include: { market: true } }),
    ]);

    await this.prisma.$transaction(async (tx) => {
      for (const entry of transactions) {
        const sourceType = entry.type === 'SEND' ? AccountingSourceType.DISBURSEMENT : AccountingSourceType.COLLECTION;
        const exists = await tx.accountingVoucher.findUnique({
          where: { dayCloseId_sourceType_sourceId: { dayCloseId: close.id, sourceType, sourceId: entry.id } },
          select: { id: true },
        });
        if (exists) continue;
        const amount = Number(entry.amount || 0);
        const lateCharge = entry.type === 'RECEIVE' ? Number(entry.latePaymentCharge || 0) : 0;
        const total = amount + lateCharge;
        const party = `${entry.shopOwner.customerCode} · ${entry.shopOwner.shopName}`;
        const lines = entry.type === 'SEND'
          ? [
              { accountCode: '1200', accountName: 'Loan Receivable', debit: this.money(amount), credit: this.money(0), party, memo: entry.transactionNo },
              { accountCode: '1000', accountName: 'Cash on Hand', debit: this.money(0), credit: this.money(amount), party, memo: entry.paymentMode },
            ]
          : [
              { accountCode: '1000', accountName: 'Cash on Hand', debit: this.money(total), credit: this.money(0), party, memo: entry.paymentMode },
              { accountCode: '1200', accountName: 'Loan Receivable', debit: this.money(0), credit: this.money(amount), party, memo: entry.transactionNo },
              ...(lateCharge > 0 ? [{ accountCode: '4100', accountName: 'Late Fee Income', debit: this.money(0), credit: this.money(lateCharge), party, memo: entry.transactionNo }] : []),
            ];
        await tx.accountingVoucher.create({
          data: {
            voucherNo: `JV-${this.dateKey(entry.entryDate)}-${close.managerId}-${sourceType === AccountingSourceType.DISBURSEMENT ? 'D' : 'C'}-${entry.id}`,
            businessDate: entry.entryDate,
            sourceType,
            sourceId: entry.id,
            description: entry.type === 'SEND' ? `Loan distributed to ${party}` : `Collection received from ${party}`,
            managerId: close.managerId,
            branchId: close.branchId,
            marketId: entry.marketId,
            dayCloseId: close.id,
            totalDebit: this.money(total),
            totalCredit: this.money(total),
            lines: { create: lines },
          },
        });
      }

      for (const expense of expenses) {
        const sourceType = AccountingSourceType.EXPENSE;
        const exists = await tx.accountingVoucher.findUnique({
          where: { dayCloseId_sourceType_sourceId: { dayCloseId: close.id, sourceType, sourceId: expense.id } },
          select: { id: true },
        });
        if (exists) continue;
        const amount = Number(expense.amount || 0);
        await tx.accountingVoucher.create({
          data: {
            voucherNo: `JV-${this.dateKey(expense.expenseDate)}-${close.managerId}-E-${expense.id}`,
            businessDate: expense.expenseDate,
            sourceType,
            sourceId: expense.id,
            description: `${expense.category.replace(/_/g, ' ')} expense${expense.paidTo ? ` paid to ${expense.paidTo}` : ''}`,
            managerId: close.managerId,
            branchId: close.branchId,
            marketId: expense.marketId,
            dayCloseId: close.id,
            totalDebit: this.money(amount),
            totalCredit: this.money(amount),
            lines: {
              create: [
                { accountCode: '5000', accountName: 'Operating Expense', debit: this.money(amount), credit: this.money(0), party: expense.paidTo, memo: expense.notes },
                { accountCode: '1000', accountName: 'Cash on Hand', debit: this.money(0), credit: this.money(amount), party: expense.paidTo, memo: expense.category },
              ],
            },
          },
        });
      }

      for (const handover of handovers) {
        const sourceType = AccountingSourceType.CASH_HANDOVER;
        const exists = await tx.accountingVoucher.findUnique({
          where: { dayCloseId_sourceType_sourceId: { dayCloseId: close.id, sourceType, sourceId: handover.id } },
          select: { id: true },
        });
        if (exists) continue;
        const amount = Number(handover.verifiedAmount ?? handover.submittedAmount ?? 0);
        const party = handover.agent.user.fullName;
        await tx.accountingVoucher.create({
          data: {
            voucherNo: `JV-${this.dateKey(handover.handoverDate)}-${close.managerId}-H-${handover.id}`,
            businessDate: handover.handoverDate,
            sourceType,
            sourceId: handover.id,
            description: `Cash custody received from agent ${party}`,
            managerId: close.managerId,
            branchId: close.branchId,
            marketId: handover.marketId,
            dayCloseId: close.id,
            totalDebit: this.money(amount),
            totalCredit: this.money(amount),
            lines: {
              create: [
                { accountCode: '1010', accountName: 'Manager Cash Custody', debit: this.money(amount), credit: this.money(0), party, memo: `Handover ${handover.id}` },
                { accountCode: '1011', accountName: 'Agent Cash Custody', debit: this.money(0), credit: this.money(amount), party, memo: `Handover ${handover.id}` },
              ],
            },
          },
        });
      }

      for (const movement of cashMovements) {
        const sourceType = AccountingSourceType.CASH_MOVEMENT;
        const exists = await tx.accountingVoucher.findUnique({ where: { dayCloseId_sourceType_sourceId: { dayCloseId: close.id, sourceType, sourceId: movement.id } }, select: { id: true } });
        if (exists) continue;
        const amount = Number(movement.amount);
        const cashDebit = ['BANK_WITHDRAWAL', 'CASH_ADJUSTMENT_IN'].includes(movement.type);
        const counterpart = movement.type.startsWith('BANK_') ? { code: '1100', name: 'Bank Account' } : { code: '3900', name: 'Cash Adjustment' };
        await tx.accountingVoucher.create({
          data: {
            voucherNo: `JV-${this.dateKey(movement.movementDate)}-${close.managerId}-M-${movement.id}`,
            businessDate: movement.movementDate,
            sourceType,
            sourceId: movement.id,
            description: `${movement.type.replace(/_/g, ' ')}${movement.reference ? ` · ${movement.reference}` : ''}`,
            managerId: close.managerId,
            branchId: close.branchId,
            marketId: movement.marketId,
            dayCloseId: close.id,
            totalDebit: this.money(amount),
            totalCredit: this.money(amount),
            lines: { create: [
              { accountCode: cashDebit ? '1000' : counterpart.code, accountName: cashDebit ? 'Cash on Hand' : counterpart.name, debit: this.money(amount), credit: this.money(0), memo: movement.notes },
              { accountCode: cashDebit ? counterpart.code : '1000', accountName: cashDebit ? counterpart.name : 'Cash on Hand', debit: this.money(0), credit: this.money(amount), memo: movement.notes },
            ] },
          },
        });
      }
    });
  }

  async listForUser(filters: LedgerFilters, user: any) {
    const role = user?.role?.name || user?.role;
    const where: Prisma.AccountingVoucherWhereInput = {};
    if (filters.branchId) where.branchId = Number(filters.branchId);
    if (filters.managerId) where.managerId = Number(filters.managerId);
    if (filters.marketId) where.marketId = Number(filters.marketId);
    if (filters.sourceType) where.sourceType = filters.sourceType;
    if (filters.startDate || filters.endDate) {
      const end = filters.endDate ? new Date(filters.endDate) : undefined;
      end?.setHours(23, 59, 59, 999);
      where.businessDate = {
        ...(filters.startDate ? { gte: startOfBusinessDay(filters.startDate) } : {}),
        ...(end ? { lte: end } : {}),
      };
    }
    if (role === 'MANAGER') {
      const manager = await this.ownManager(user);
      where.managerId = manager.id;
      where.branchId = manager.branchId;
    }
    return this.prisma.accountingVoucher.findMany({
      where,
      orderBy: [{ businessDate: 'desc' }, { id: 'desc' }],
      include: {
        lines: { orderBy: { id: 'asc' } },
        manager: { include: { user: true } },
        branch: true,
        market: true,
        dayClose: true,
      },
    });
  }

  async reconciliationForUser(date: string, requestedManagerId: number | undefined, user: any) {
    const role = user?.role?.name || user?.role;
    const manager = role === 'MANAGER' ? await this.ownManager(user) : requestedManagerId
      ? await this.prisma.manager.findUnique({ where: { id: requestedManagerId }, select: { id: true, branchId: true } })
      : null;
    if (!manager) throw new NotFoundException('Manager is required for reconciliation.');
    const start = new Date(date);
    start.setHours(0, 0, 0, 0);
    const end = new Date(start);
    end.setHours(23, 59, 59, 999);
    const [close, vouchers, managerRecord, priorSent, priorReceived, priorExpenses, priorMovements, sent, received, expenses, movements] = await Promise.all([
      this.prisma.dayClose.findFirst({ where: { managerId: manager.id, marketId: null, closeDate: { gte: start, lte: end } } }),
      this.prisma.accountingVoucher.findMany({ where: { managerId: manager.id, businessDate: { gte: start, lte: end } }, include: { lines: true } }),
      this.prisma.manager.findUnique({ where: { id: manager.id }, select: { openingCash: true } }),
      this.prisma.moneyTransaction.aggregate({ where: { managerId: manager.id, type: 'SEND', status: { not: 'CANCELLED' }, entryDate: { lt: start } }, _sum: { amount: true } }),
      this.prisma.moneyTransaction.aggregate({ where: { managerId: manager.id, type: 'RECEIVE', status: 'COMPLETED', isGap: false, entryDate: { lt: start } }, _sum: { amount: true, latePaymentCharge: true } }),
      this.prisma.dailyExpense.aggregate({ where: { managerId: manager.id, expenseDate: { lt: start } }, _sum: { amount: true } }),
      this.prisma.cashMovement.findMany({ where: { managerId: manager.id, movementDate: { lt: start } } }),
      this.prisma.moneyTransaction.aggregate({ where: { managerId: manager.id, type: 'SEND', status: { not: 'CANCELLED' }, entryDate: { gte: start, lte: end } }, _sum: { amount: true } }),
      this.prisma.moneyTransaction.aggregate({ where: { managerId: manager.id, type: 'RECEIVE', status: 'COMPLETED', isGap: false, entryDate: { gte: start, lte: end } }, _sum: { amount: true, latePaymentCharge: true } }),
      this.prisma.dailyExpense.aggregate({ where: { managerId: manager.id, expenseDate: { gte: start, lte: end } }, _sum: { amount: true } }),
      this.prisma.cashMovement.findMany({ where: { managerId: manager.id, movementDate: { gte: start, lte: end } } }),
    ]);
    const debit = vouchers.reduce((sum, voucher) => sum + Number(voucher.totalDebit), 0);
    const credit = vouchers.reduce((sum, voucher) => sum + Number(voucher.totalCredit), 0);
    const movementNet = (items: Array<{ type: CashMovementType; amount: unknown }>) => items.reduce((sum, item) => sum + (['BANK_WITHDRAWAL', 'CASH_ADJUSTMENT_IN'].includes(item.type) ? Number(item.amount) : -Number(item.amount)), 0);
    const liveOpening = Number(managerRecord?.openingCash || 0)
      - Number(priorSent._sum.amount || 0)
      + Number(priorReceived._sum.amount || 0)
      + Number(priorReceived._sum.latePaymentCharge || 0)
      - Number(priorExpenses._sum.amount || 0)
      + movementNet(priorMovements);
    const liveDistributed = Number(sent._sum.amount || 0);
    const liveCollected = Number(received._sum.amount || 0) + Number(received._sum.latePaymentCharge || 0);
    const liveExpenses = Number(expenses._sum.amount || 0);
    const liveCashMovement = movementNet(movements);
    return {
      date,
      managerId: manager.id,
      dayCloseId: close?.id,
      dayCloseStatus: close?.status || 'OPEN',
      openingCash: Number(close?.openingCash ?? liveOpening),
      distributed: Number(close?.sentAmount ?? liveDistributed),
      collected: Number(close?.receivedAmount ?? liveCollected),
      expenses: Number(close?.expenseAmount ?? liveExpenses),
      cashMovement: Number(close?.cashMovementAmount ?? liveCashMovement),
      expectedClosingCash: Number(close?.handoverAmount ?? (liveOpening - liveDistributed + liveCollected - liveExpenses + liveCashMovement)),
      voucherCount: vouchers.length,
      totalDebit: debit,
      totalCredit: credit,
      balanced: Math.abs(debit - credit) < 0.005,
    };
  }
}
