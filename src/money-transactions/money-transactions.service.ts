import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, MoneyFlowType } from '@prisma/client';
import { INCLUDE_IMPORTED, PrismaService } from '../shared/prisma.service';
import { CreateMoneyTransactionDto } from './dto/create-money-transaction.dto';
import { FilterMoneyTransactionsDto } from './dto/filter-money-transactions.dto';
import { UpdateMoneyTransactionDto } from './dto/update-money-transaction.dto';
import { businessDateKey, assertNotFutureDate, addDaysToKey, inputDateKey, LATE_CHARGE_GRACE_DAYS } from '../common/business-date';
import { AccountingLedgerService } from '../accounting-ledger/accounting-ledger.service';
import { agentMarketIds } from '../common/agent-markets';
import { nextSequence } from '../common/sequence';

@Injectable()
export class MoneyTransactionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly accountingLedger: AccountingLedgerService,
  ) {}

  private money(value: number) {
    return Number(value || 0).toFixed(2);
  }

  private dayRange(input: string | Date) {
    const start = new Date(input);
    start.setHours(0, 0, 0, 0);
    const end = new Date(start);
    end.setHours(23, 59, 59, 999);
    return { start, end };
  }

  private async ensureDayOpen(managerId: number, entryDate: string | Date, marketId?: number | null) {
    const { start, end } = this.dayRange(entryDate);
    const closed = await this.prisma.dayClose.findFirst({
      where: {
        managerId,
        OR: marketId ? [{ marketId }, { marketId: null }] : [{ marketId: null }],
        closeDate: { gte: start, lte: end },
        status: { in: ['SUBMITTED', 'APPROVED'] },
      },
    });

    if (closed) {
      throw new BadRequestException('This day is already closed. Entries are read-only after day close is submitted.');
    }
  }

  private async ensureNoDuplicateCollection(dto: CreateMoneyTransactionDto, excludeId?: number) {
    if (dto.type !== 'RECEIVE') return;
    const { start, end } = this.dayRange(dto.entryDate);
    const duplicate = await this.prisma.moneyTransaction.findFirst({
      where: {
        ...(excludeId ? { id: { not: excludeId } } : {}),
        type: 'RECEIVE',
        shopOwnerId: dto.shopOwnerId,
        status: { not: 'CANCELLED' },
        ...INCLUDE_IMPORTED,
        entryDate: { gte: start, lte: end },
      },
    });
    if (duplicate) {
      throw new BadRequestException('Duplicate collection blocked. This customer already has a collection entry for this date. Verify or edit the existing entry instead.');
    }
  }

  /**
   * Repayment-collection rules (used by create, manager edit/verify and approved corrections):
   * - no collections on a closed loan; loan must belong to the customer
   * - amount can never exceed the outstanding balance (pending entries count, so the
   *   last installment cannot be collected twice)
   * - a full payoff must equal the outstanding balance exactly
   * - late charge is extra (never reduces the balance) and allowed only from
   *   LATE_CHARGE_GRACE_DAYS days after the loan end date
   */
  private async assertCollectionLimits(params: {
    loanAccountId?: number | null;
    shopOwnerId?: number;
    amount: number;
    lateCharge: number;
    isGap: boolean;
    entryDate: string | Date;
    excludeId?: number;
    isPayoff?: boolean;
    requireActive?: boolean;
  }) {
    if (!params.loanAccountId) throw new BadRequestException('A loan account is required for repayment collection.');
    const loan = await this.prisma.loanAccount.findUnique({ where: { id: params.loanAccountId } });
    if (!loan) throw new NotFoundException('Loan account not found.');
    if (params.shopOwnerId && loan.shopOwnerId !== params.shopOwnerId) throw new BadRequestException('This loan account does not belong to the selected customer.');
    if (params.requireActive && loan.status !== 'ACTIVE') {
      throw new BadRequestException(`Loan ${loan.accountNo} is ${loan.status.toLowerCase()}. No more collections can be recorded on it.`);
    }
    const collected = await this.prisma.moneyTransaction.aggregate({
      where: {
        loanAccountId: loan.id,
        type: 'RECEIVE',
        isGap: false,
        status: { in: ['PENDING', 'COMPLETED'] },
        // Opening-balance collections reduce the outstanding balance too.
        ...INCLUDE_IMPORTED,
        ...(params.excludeId ? { id: { not: params.excludeId } } : {}),
      },
      _sum: { amount: true },
    });
    const outstanding = Math.round((Number(loan.totalReceivable || 0) - Number(collected._sum.amount || 0)) * 100) / 100;
    if (!params.isGap) {
      if (params.amount > outstanding + 0.005) {
        throw new BadRequestException(`Amount ${this.money(params.amount)} is more than the outstanding balance ${this.money(Math.max(0, outstanding))} on ${loan.accountNo}.`);
      }
      if (params.isPayoff && Math.abs(params.amount - outstanding) > 0.005) {
        throw new BadRequestException(`A full payoff must be exactly the outstanding balance ${this.money(Math.max(0, outstanding))}.`);
      }
    }
    if (params.lateCharge > 0) {
      if (params.isGap) throw new BadRequestException('A gap day cannot carry a late charge.');
      if (!loan.maturityDate) throw new BadRequestException('This loan has no end date, so a late charge cannot be added.');
      const loanEnd = businessDateKey(loan.maturityDate);
      const allowedFrom = addDaysToKey(loanEnd, LATE_CHARGE_GRACE_DAYS);
      if (inputDateKey(params.entryDate) < allowedFrom) {
        throw new BadRequestException(`Late charge is allowed only from ${allowedFrom} (${LATE_CHARGE_GRACE_DAYS} days after the loan end date ${loanEnd}).`);
      }
    }
    return { loan, outstanding };
  }

  private async ensureAgentCanCollectMarket(agentId: number | undefined, marketId: number, managerId: number) {
    if (!agentId) return;
    const agent = await this.prisma.agent.findFirst({
      where: { id: agentId, managerId, isActive: true },
      include: { market: true },
    });
    if (!agent) throw new BadRequestException('Selected agent is not active for this manager.');
    const marketIds = await agentMarketIds(this.prisma, agent);
    if (!marketIds.length) throw new BadRequestException('Selected agent has no market assigned. Assign a market from Agents first.');
    if (!marketIds.includes(marketId)) throw new BadRequestException('Selected agent is not assigned to this market.');
  }

  private async refreshLoanStatus(tx: Prisma.TransactionClient, loanAccountId?: number | null) {
    if (!loanAccountId) return;
    const loan = await tx.loanAccount.findUnique({ where: { id: loanAccountId } });
    if (!loan || loan.status !== 'ACTIVE') return;

    const collected = await tx.moneyTransaction.aggregate({
      where: { ...INCLUDE_IMPORTED, loanAccountId, type: 'RECEIVE', isGap: false, status: 'COMPLETED' },
      _sum: { amount: true, latePaymentCharge: true },
    });
    // Late charges are extra income; only installment amounts repay the loan.
    const paid = Number(collected._sum.amount || 0);
    if (paid >= Number(loan.totalReceivable || 0) - 0.005) {
      await tx.loanAccount.update({ where: { id: loanAccountId }, data: { status: 'CLOSED' } });
      await tx.auditLog.create({
        data: {
          action: 'LOAN_AUTO_CLOSED',
          resource: 'LoanAccount',
          detail: `Loan ${loan.accountNo} closed automatically after full collection.`,
        },
      });
    }
  }

  async create(dto: CreateMoneyTransactionDto) {
    assertNotFutureDate(dto.entryDate, 'Entry date');
    const prefix = dto.type === 'SEND' ? 'SM' : 'RM';
    const {
      amount, dailyInstallment, totalDays, totalReceivable, latePaymentCharge = 0,
      processingFee = 0, otherCharges = 0, kfsAcknowledgedAt, isPayoff, ...transactionDto
    } = dto;
    if (isPayoff) transactionDto.purpose = 'Loan full payoff';

    if (dto.type === 'SEND' && !dto.loanAccountId && (!dailyInstallment || !totalDays || !totalReceivable)) {
      throw new BadRequestException('Total receivable, daily collection amount, and total days are required for first loan amount.');
    }

    if (dto.type === 'SEND' && amount <= 0) {
      throw new BadRequestException('Loan disbursement amount must be greater than zero.');
    }

    if (dto.type === 'SEND' && totalReceivable && totalReceivable < amount) {
      throw new BadRequestException('Total receivable with interest cannot be less than principal amount.');
    }

    if (dto.type === 'SEND') {
      const owner = await this.prisma.shopOwner.findUnique({ where: { id: dto.shopOwnerId } });
      if (!owner) throw new NotFoundException('Customer not found.');
      if (owner.kycStatus !== 'VERIFIED') {
        throw new BadRequestException(`New loan blocked. Customer KYC status is ${owner.kycStatus}. A manager must verify KYC first.`);
      }
      if (owner.customerStatus && ['HOLD', 'DO_NOT_LOAN'].includes(owner.customerStatus)) {
        throw new BadRequestException(`New loan blocked. Customer status is ${owner.customerStatus}.`);
      }
      const activeLoan = await this.prisma.loanAccount.findFirst({ where: { shopOwnerId: dto.shopOwnerId, status: 'ACTIVE' } });
      if (activeLoan && !dto.loanAccountId) throw new BadRequestException('This customer already has an active loan. Close it before renewal.');
    }

    if (dto.type === 'RECEIVE' && !dto.loanAccountId) {
      throw new BadRequestException('A loan account is required for repayment collection.');
    }

    if (dto.type === 'RECEIVE' && amount <= 0 && !dto.isGap) {
      throw new BadRequestException('Collection amount must be greater than zero unless this is marked as a gap day.');
    }

    if (dto.type === 'RECEIVE' && dto.isGap && !dto.notes?.trim()) {
      throw new BadRequestException('Gap reason is required.');
    }

    if (dto.type !== 'RECEIVE' && latePaymentCharge > 0) {
      throw new BadRequestException('Late payment charge can only be added to repayment collections.');
    }

    if (dto.type === 'RECEIVE') {
      await this.assertCollectionLimits({
        loanAccountId: dto.loanAccountId,
        shopOwnerId: dto.shopOwnerId,
        amount,
        lateCharge: latePaymentCharge,
        isGap: Boolean(dto.isGap),
        entryDate: dto.entryDate,
        isPayoff: Boolean(isPayoff),
        requireActive: true,
      });
    }
    if (isPayoff && (dto.type !== 'RECEIVE' || dto.isGap)) throw new BadRequestException('Only a repayment collection can be a full payoff.');

    await this.ensureDayOpen(dto.managerId, dto.entryDate, dto.marketId);
    // A full payoff is allowed even when today's installment was already recorded.
    if (!isPayoff) await this.ensureNoDuplicateCollection(dto);
    if (dto.type === 'RECEIVE') await this.ensureAgentCanCollectMarket(dto.agentId, dto.marketId, dto.managerId);

    return this.prisma.$transaction(async (tx) => {
      // Race-safe: reserved with a row lock, never reused.
      const sequenceValue = await nextSequence(tx, prefix, async () => {
        const last = await tx.moneyTransaction.findMany({ where: { transactionNo: { startsWith: `${prefix}-` } }, select: { transactionNo: true } });
        return Math.max(1000, ...last.map((item) => Number(item.transactionNo.slice(prefix.length + 1)) || 0));
      });
      const transactionNo = `${prefix}-${String(sequenceValue).padStart(4, '0')}`;
      let loanAccountId = dto.loanAccountId;

      if (dto.type === 'SEND' && !loanAccountId) {
        const loanCount = (await nextSequence(tx, `LN-${dto.shopOwnerId}`, async () => 1000 + (await tx.loanAccount.count({ where: { shopOwnerId: dto.shopOwnerId } })))) - 1001;
        const maturityDate = new Date(dto.entryDate);
        maturityDate.setDate(maturityDate.getDate() + totalDays! - 1);
        const loanAccount = await tx.loanAccount.create({
          data: {
            accountNo: `LN-${dto.shopOwnerId}-${String(loanCount + 1001).padStart(4, '0')}`,
            shopOwnerId: dto.shopOwnerId,
            principalAmount: this.money(amount),
            totalReceivable: this.money(totalReceivable!),
            dailyInstallment: this.money(dailyInstallment!),
            totalDays: totalDays!,
            startDate: new Date(dto.entryDate),
            maturityDate,
            processingFee: this.money(processingFee),
            otherCharges: this.money(otherCharges),
            netDisbursedAmount: this.money(Math.max(0, amount - processingFee - otherCharges)),
            kfsAcknowledgedAt: kfsAcknowledgedAt ? new Date(kfsAcknowledgedAt) : null,
            notes: dto.notes,
          },
        });

        loanAccountId = loanAccount.id;
      }

      const created = await tx.moneyTransaction.create({
        data: {
          ...transactionDto,
          amount: this.money(amount),
          latePaymentCharge: this.money(dto.type === 'RECEIVE' && !dto.isGap ? latePaymentCharge : 0),
          loanAccountId,
          transactionNo,
          entryDate: new Date(dto.entryDate),
        },
        include: {
          shopOwner: true,
          market: true,
          manager: { include: { user: true } },
          agent: { include: { user: true } },
          loanAccount: true,
        },
      });
      if (created.type === 'RECEIVE' && created.status === 'COMPLETED') await this.refreshLoanStatus(tx, created.loanAccountId);
      return created;
    });
  }

  async createForUser(dto: CreateMoneyTransactionDto, user?: { sub?: number; id?: number; role?: string }) {
    const role = (user as any)?.role?.name || user?.role;
    if (role === 'MANAGER') {
      if (dto.type === 'RECEIVE') {
        throw new BadRequestException('Managers cannot add daily collections. Review, edit, or verify the assigned agent submission instead.');
      }
      const manager = await this.prisma.manager.findUnique({ where: { userId: user?.id }, select: { id: true, branchId: true } });
      if (!manager) throw new NotFoundException('Manager profile not found.');
      const owner = await this.prisma.shopOwner.findFirst({
        where: { id: dto.shopOwnerId, managerId: manager.id, marketId: dto.marketId, market: { branchId: manager.branchId } },
      });
      if (!owner) throw new BadRequestException('Customer or market is outside this manager scope.');
      return this.create({ ...dto, managerId: manager.id, agentId: undefined });
    }
    if (role !== 'AGENT') return this.create(dto);

    const userId = user?.sub || user?.id;
    if (!userId) throw new BadRequestException('Agent user is required.');
    const agent = await this.prisma.agent.findFirst({
      where: { userId, isActive: true },
      include: { market: true },
    });
    if (!agent) throw new BadRequestException('Agent account is not active.');
    const marketIds = await agentMarketIds(this.prisma, agent);
    if (!marketIds.length) throw new BadRequestException('No market assigned. Ask manager to assign a market.');
    if (dto.type !== 'RECEIVE') throw new BadRequestException('Agents can submit repayment collections only.');

    const shopOwner = await this.prisma.shopOwner.findFirst({
      where: { id: dto.shopOwnerId, marketId: { in: marketIds }, managerId: agent.managerId, isActive: true },
      include: { loanAccounts: true },
    });
    if (!shopOwner) throw new BadRequestException('Customer does not belong to your assigned market.');

    const transaction = await this.create({
      ...dto,
      managerId: agent.managerId,
      agentId: agent.id,
      // Record against the customer's own market (agents may cover several markets).
      marketId: shopOwner.marketId,
      status: 'PENDING' as any,
    });
    const manager = await this.prisma.manager.findUnique({ where: { id: agent.managerId }, include: { user: true } });
    if (manager) {
      await this.prisma.notification.create({
        data: {
          userId: manager.userId,
          title: 'Agent collection pending',
          message: `${transaction.agent?.user.fullName || 'Agent'} submitted ${transaction.isGap ? 'a gap' : this.money(Number(transaction.amount))} for ${transaction.shopOwner.shopName}.`,
          meta: { transactionId: transaction.id, agentId: agent.id, marketId: shopOwner.marketId },
        },
      });
    }
    return transaction;
  }

  list(filters: FilterMoneyTransactionsDto, marketIds?: number[]) {
    const where: any = {};
    if (filters.type) where.type = filters.type;
    if (filters.marketId) where.marketId = filters.marketId;
    else if (marketIds) where.marketId = { in: marketIds };
    if (filters.managerId) where.managerId = filters.managerId;
    if (filters.shopOwnerId) where.shopOwnerId = filters.shopOwnerId;
    if (filters.agentId) where.agentId = filters.agentId;
    if (filters.status) where.status = filters.status;
    if (filters.branchId) where.market = { branchId: filters.branchId };
    if (filters.startDate || filters.endDate) {
      where.entryDate = {};
      if (filters.startDate) where.entryDate.gte = new Date(filters.startDate);
      if (filters.endDate) {
        const endDate = new Date(filters.endDate);
        endDate.setHours(23, 59, 59, 999);
        where.entryDate.lte = endDate;
      }
    }

    return this.prisma.moneyTransaction.findMany({
      where,
      orderBy: { entryDate: 'desc' },
      include: {
        shopOwner: true,
        market: { include: { branch: true } },
        manager: { include: { user: true } },
        agent: { include: { user: true } },
        loanAccount: true,
      },
    });
  }

  async listForUser(filters: FilterMoneyTransactionsDto, user?: { sub?: number; id?: number; role?: string }) {
    const role = (user as any)?.role?.name || user?.role;
    if (role === 'MANAGER') {
      const manager = await this.prisma.manager.findUnique({ where: { userId: user?.id }, select: { id: true, branchId: true } });
      if (!manager) return [];
      return this.list({ ...filters, managerId: manager.id, branchId: manager.branchId });
    }
    if (['ADMIN', 'SUPER_ADMIN'].includes(String(role))) {
      const records = await this.list(filters);
      if (!records.length) return records;
      // reduce, not Math.min(...spread): spreading tens of thousands of rows overflows the stack.
      const times = records.map((item) => item.entryDate.getTime());
      const start = filters.startDate ? new Date(filters.startDate) : new Date(times.reduce((a, b) => Math.min(a, b)));
      start.setHours(0, 0, 0, 0);
      const end = filters.endDate ? new Date(filters.endDate) : new Date(times.reduce((a, b) => Math.max(a, b)));
      end.setHours(23, 59, 59, 999);
      const closes = await this.prisma.dayClose.findMany({
        where: {
          status: { in: ['SUBMITTED', 'APPROVED'] },
          closeDate: { gte: start, lte: end },
          ...(filters.branchId ? { branchId: Number(filters.branchId) } : {}),
          ...(filters.managerId ? { managerId: Number(filters.managerId) } : {}),
          ...(filters.marketId ? { OR: [{ marketId: Number(filters.marketId) }, { marketId: null }] } : {}),
        },
        select: { managerId: true, marketId: true, closeDate: true },
      });
      // Same match as before (manager + business date, and the close's market or a
      // branch-wide close), as set lookups instead of records × closes comparisons.
      const closed = new Set(closes.map((close) => `${close.managerId}|${close.marketId ?? '*'}|${businessDateKey(close.closeDate)}`));
      return records.filter((record) => {
        const day = businessDateKey(record.entryDate);
        return closed.has(`${record.managerId}|*|${day}`) || closed.has(`${record.managerId}|${record.marketId}|${day}`);
      });
    }
    if (role !== 'AGENT') return this.list(filters);

    const userId = user?.sub || user?.id;
    if (!userId) return [];
    const agent = await this.prisma.agent.findFirst({ where: { userId, isActive: true } });
    if (!agent) return [];
    const marketIds = await agentMarketIds(this.prisma, agent);
    if (!marketIds.length) return [];
    if (filters.marketId && !marketIds.includes(Number(filters.marketId))) return [];
    return this.list({
      ...filters,
      type: 'RECEIVE' as any,
      managerId: agent.managerId,
      agentId: agent.id,
    }, filters.marketId ? undefined : marketIds);
  }

  findOne(id: number) {
    return this.prisma.moneyTransaction.findUnique({
      where: { id },
      include: {
        shopOwner: true,
        market: { include: { branch: true } },
        manager: { include: { user: true } },
        agent: { include: { user: true } },
        loanAccount: true,
      },
    });
  }

  async findOneForUser(id: number, user: any) {
    const role = user?.role?.name || user?.role;
    if (!['MANAGER', 'AGENT'].includes(role)) return this.findOne(id);
    const record = role === 'MANAGER'
      ? await this.prisma.manager.findUnique({ where: { userId: user.id }, select: { id: true } })
      : await this.prisma.agent.findUnique({ where: { userId: user.id }, select: { id: true, managerId: true, marketId: true } });
    const agentMarkets = role === 'AGENT' && record ? await agentMarketIds(this.prisma, record as any) : [];
    const transaction = await this.prisma.moneyTransaction.findFirst({
      where: role === 'MANAGER'
        ? { id, managerId: (record as any)?.id || -1 }
        : { id, type: 'RECEIVE', agentId: (record as any)?.id || -1, managerId: (record as any)?.managerId || -1, marketId: { in: agentMarkets.length ? agentMarkets : [-1] } },
    });
    if (!transaction) throw new NotFoundException('Transaction not found in your assigned scope.');
    return this.findOne(id);
  }

  async update(id: number, dto: UpdateMoneyTransactionDto) {
    assertNotFutureDate(dto.entryDate, 'Entry date');
    const existing = await this.prisma.moneyTransaction.findUnique({
      where: { id },
      include: { loanAccount: true },
    });

    if (!existing) throw new NotFoundException('Money transaction not found.');
    await this.ensureDayOpen(existing.managerId, existing.entryDate, existing.marketId);
    if (dto.entryDate) await this.ensureDayOpen(existing.managerId, dto.entryDate, existing.marketId);

    const amount = dto.amount ?? Number(existing.amount);
    const isGap = dto.isGap ?? existing.isGap;
    const paymentMode = dto.paymentMode ?? existing.paymentMode;
    const latePaymentCharge = dto.latePaymentCharge ?? Number(existing.latePaymentCharge || 0);
    if (existing.type === 'RECEIVE' && (dto.amount !== undefined || dto.latePaymentCharge !== undefined || dto.isGap !== undefined || dto.entryDate !== undefined)) {
      await this.assertCollectionLimits({
        loanAccountId: existing.loanAccountId,
        amount: (dto.isGap ?? existing.isGap) ? 0 : amount,
        lateCharge: (dto.isGap ?? existing.isGap) ? 0 : latePaymentCharge,
        isGap: dto.isGap ?? existing.isGap,
        entryDate: dto.entryDate ?? existing.entryDate,
        excludeId: id,
      });
    }

    if (existing.type === 'SEND' && amount <= 0) {
      throw new BadRequestException('Loan disbursement amount must be greater than zero.');
    }

    if (existing.type === 'RECEIVE' && amount <= 0 && !isGap) {
      throw new BadRequestException('Collection amount must be greater than zero unless this is marked as a gap day.');
    }

    if (existing.type === 'RECEIVE' && isGap && !dto.notes?.trim() && !existing.notes?.trim()) {
      throw new BadRequestException('Gap reason is required.');
    }

    if (existing.type !== 'RECEIVE' && latePaymentCharge > 0) {
      throw new BadRequestException('Late payment charge can only be added to repayment collections.');
    }

    if (existing.type === 'SEND' && dto.totalReceivable && dto.totalReceivable < amount) {
      throw new BadRequestException('Total receivable with interest cannot be less than principal amount.');
    }
    if (existing.type === 'RECEIVE' && dto.agentId !== undefined) {
      await this.ensureAgentCanCollectMarket(dto.agentId, existing.marketId, existing.managerId);
    }
    if (existing.type === 'RECEIVE' && dto.entryDate) {
      await this.ensureNoDuplicateCollection({
        type: 'RECEIVE' as any,
        shopOwnerId: existing.shopOwnerId,
        loanAccountId: existing.loanAccountId || undefined,
        managerId: existing.managerId,
        agentId: existing.agentId || undefined,
        marketId: existing.marketId,
        amount,
        latePaymentCharge,
        paymentMode: paymentMode as any,
        entryDate: dto.entryDate,
        collectionDay: dto.collectionDay ?? existing.collectionDay ?? undefined,
        isGap,
        purpose: dto.purpose ?? existing.purpose ?? undefined,
        notes: dto.notes ?? existing.notes ?? undefined,
        status: dto.status as any,
      }, existing.id);
    }

    const transactionData: Prisma.MoneyTransactionUpdateInput = {
      ...(dto.amount !== undefined ? { amount: this.money(dto.amount) } : {}),
      ...(dto.latePaymentCharge !== undefined ? { latePaymentCharge: this.money(dto.latePaymentCharge) } : {}),
      ...(dto.paymentMode ? { paymentMode } : {}),
      ...(dto.entryDate ? { entryDate: new Date(dto.entryDate) } : {}),
      ...(dto.collectionDay !== undefined ? { collectionDay: dto.collectionDay } : {}),
      ...(dto.agentId !== undefined ? { agent: { connect: { id: dto.agentId } } } : {}),
      ...(dto.isGap !== undefined ? { isGap } : {}),
      ...(dto.purpose !== undefined ? { purpose: dto.purpose } : {}),
      ...(dto.notes !== undefined ? { notes: dto.notes } : {}),
      ...(dto.status ? { status: dto.status } : {}),
      ...(isGap ? { amount: this.money(0), latePaymentCharge: this.money(0), paymentMode: 'CASH' } : {}),
    };

    return this.prisma.$transaction(async (tx) => {
      if (existing.type === 'SEND' && existing.loanAccountId) {
        await tx.loanAccount.update({
          where: { id: existing.loanAccountId },
          data: {
            ...(dto.amount !== undefined ? { principalAmount: this.money(dto.amount) } : {}),
            ...(dto.totalReceivable !== undefined ? { totalReceivable: this.money(dto.totalReceivable) } : {}),
            ...(dto.dailyInstallment !== undefined ? { dailyInstallment: this.money(dto.dailyInstallment) } : {}),
            ...(dto.totalDays !== undefined ? { totalDays: dto.totalDays } : {}),
            ...(dto.entryDate ? { startDate: new Date(dto.entryDate) } : {}),
            ...(dto.notes !== undefined ? { notes: dto.notes } : {}),
          },
        });
      }

      const updated = await tx.moneyTransaction.update({
        where: { id },
        data: transactionData,
        include: {
          shopOwner: true,
          market: { include: { branch: true } },
          manager: { include: { user: true } },
          agent: { include: { user: true } },
          loanAccount: true,
        },
      });
      if (updated.type === 'RECEIVE' && updated.status === 'COMPLETED') await this.refreshLoanStatus(tx, updated.loanAccountId);
      if (existing.status === 'PENDING' && dto.status && ['COMPLETED', 'CANCELLED'].includes(dto.status) && updated.agent?.userId) {
        await tx.notification.create({
          data: {
            userId: updated.agent.userId,
            title: dto.status === 'COMPLETED' ? 'Collection verified' : 'Collection cancelled',
            message: `${updated.shopOwner.shopName} collection ${updated.transactionNo} was ${dto.status === 'COMPLETED' ? 'verified' : 'cancelled'} by manager.`,
            meta: { transactionId: updated.id, status: dto.status },
          },
        });
      }
      return updated;
    });
  }

  async updateForUser(id: number, dto: UpdateMoneyTransactionDto, user: any) {
    await this.findOneForUser(id, user);
    return this.update(id, dto);
  }

  listEditRequests(status?: 'PENDING' | 'APPROVED' | 'REJECTED') {
    return this.prisma.entryEditRequest.findMany({
      where: status ? { status } : {},
      orderBy: { createdAt: 'desc' },
      include: {
        requester: { select: { id: true, fullName: true, email: true } },
        reviewer: { select: { id: true, fullName: true, email: true } },
        transaction: {
          include: {
            shopOwner: true,
            market: { include: { branch: true } },
            manager: { include: { user: true } },
            loanAccount: true,
          },
        },
      },
    });
  }

  async createEditRequest(transactionId: number, user: any, reason: string, requestedData?: Record<string, unknown>) {
    const transaction = await this.findOneForUser(transactionId, user);
    if (!transaction) throw new NotFoundException('Money transaction not found.');
    const requesterId = user.id;
    if ((user?.role?.name || user?.role) === 'AGENT' && transaction.status === 'PENDING') {
      throw new BadRequestException('This entry is still pending. Ask your manager to edit it before verification.');
    }
    const existing = await this.prisma.entryEditRequest.findFirst({
      where: { transactionId, status: 'PENDING' },
    });
    if (existing) throw new BadRequestException('An edit request is already pending for this entry.');

    const request = await this.prisma.entryEditRequest.create({
      data: {
        transactionId,
        requesterId,
        reason,
        requestedData: requestedData as Prisma.InputJsonValue,
      },
      include: { requester: true, transaction: { include: { shopOwner: true } } },
    });

    const admins = await this.prisma.user.findMany({
      where: { isActive: true, role: { name: { in: ['ADMIN', 'SUPER_ADMIN'] } } },
      select: { id: true },
    });
    if (admins.length) {
      await this.prisma.notification.createMany({
        data: admins.map((admin) => ({
          userId: admin.id,
          title: 'Entry edit request',
          message: `${request.requester.fullName} requested edit approval for ${transaction.transactionNo}.`,
          meta: { editRequestId: request.id, transactionId },
        })),
      });
    }
    await this.prisma.auditLog.create({
      data: {
        userId: requesterId,
        action: 'ENTRY_EDIT_REQUESTED',
        resource: 'MoneyTransaction',
        detail: `Requested edit for ${transaction.transactionNo}: ${reason}`,
      },
    });
    return request;
  }

  async reviewEditRequest(id: number, reviewerId: number, status: 'APPROVED' | 'REJECTED', reviewNote?: string) {
    const request = await this.prisma.entryEditRequest.findUnique({
      where: { id },
      include: { transaction: true, requester: true },
    });
    if (!request) throw new NotFoundException('Edit request not found.');
    if (request.status !== 'PENDING') throw new BadRequestException('This edit request has already been reviewed.');

    if (status === 'APPROVED' && request.requestedData && typeof request.requestedData === 'object') {
      const data = request.requestedData as any;
      const originalDate = request.transaction.entryDate;
      const updatePayload: UpdateMoneyTransactionDto = {
        amount: data.amount !== undefined ? Number(data.amount) : undefined,
        paymentMode: data.paymentMode,
        entryDate: data.entryDate,
        collectionDay: data.collectionDay !== undefined ? Number(data.collectionDay) : undefined,
        latePaymentCharge: data.latePaymentCharge !== undefined ? Number(data.latePaymentCharge) : undefined,
        isGap: data.isGap,
        totalDays: data.totalDays !== undefined ? Number(data.totalDays) : undefined,
        totalReceivable: data.totalReceivable !== undefined ? Number(data.totalReceivable) : undefined,
        dailyInstallment: data.dailyInstallment !== undefined ? Number(data.dailyInstallment) : undefined,
        notes: data.notes,
      };
      await this.applyApprovedUpdate(request.transactionId, updatePayload);
      const affectedCloses = await this.recalculateSubmittedCloses(request.transaction.managerId, originalDate, request.transaction.marketId);
      // Keep the accounting books in step with the corrected entry (adjusting voucher for the difference).
      for (const close of affectedCloses) {
        await this.accountingLedger.postCorrection({
          dayCloseId: close.id,
          transactionId: request.transactionId,
          editRequestId: request.id,
          previousAmount: Number(request.transaction.amount || 0),
          previousLateCharge: Number(request.transaction.latePaymentCharge || 0),
          previousIsGap: Boolean(request.transaction.isGap),
        });
      }
      if (data.entryDate && new Date(data.entryDate).toISOString().slice(0, 10) !== originalDate.toISOString().slice(0, 10)) {
        await this.recalculateSubmittedCloses(request.transaction.managerId, new Date(data.entryDate), request.transaction.marketId);
      }
    }

    const reviewed = await this.prisma.entryEditRequest.update({
      where: { id },
      data: { status, reviewNote, reviewerId, reviewedAt: new Date() },
      include: { transaction: true, requester: true, reviewer: true },
    });
    await this.prisma.notification.create({
      data: {
        userId: request.requesterId,
        title: `Edit request ${status.toLowerCase()}`,
        message: `Your edit request for ${request.transaction.transactionNo} was ${status.toLowerCase()}.`,
        meta: { editRequestId: id, transactionId: request.transactionId },
      },
    });
    await this.prisma.auditLog.create({
      data: {
        userId: reviewerId,
        action: `ENTRY_EDIT_${status}`,
        resource: 'MoneyTransaction',
        detail: `${status} edit request ${id} for ${request.transaction.transactionNo}`,
      },
    });
    return reviewed;
  }

  private async applyApprovedUpdate(id: number, dto: UpdateMoneyTransactionDto) {
    const existing = await this.prisma.moneyTransaction.findUnique({ where: { id }, include: { loanAccount: true } });
    if (!existing) throw new NotFoundException('Money transaction not found.');
    const amount = dto.amount ?? Number(existing.amount);
    const isGap = dto.isGap ?? existing.isGap;
    if (existing.type === 'RECEIVE') {
      await this.assertCollectionLimits({
        loanAccountId: existing.loanAccountId,
        amount: isGap ? 0 : amount,
        lateCharge: isGap ? 0 : dto.latePaymentCharge ?? Number(existing.latePaymentCharge || 0),
        isGap,
        entryDate: dto.entryDate ?? existing.entryDate,
        excludeId: id,
      });
    }
    const transactionData: Prisma.MoneyTransactionUpdateInput = {
      ...(dto.amount !== undefined ? { amount: this.money(dto.amount) } : {}),
      ...(dto.latePaymentCharge !== undefined ? { latePaymentCharge: this.money(dto.latePaymentCharge) } : {}),
      ...(dto.paymentMode ? { paymentMode: dto.paymentMode as any } : {}),
      ...(dto.entryDate ? { entryDate: new Date(dto.entryDate) } : {}),
      ...(dto.collectionDay !== undefined ? { collectionDay: dto.collectionDay } : {}),
      ...(dto.isGap !== undefined ? { isGap } : {}),
      ...(dto.notes !== undefined ? { notes: dto.notes } : {}),
      ...(isGap ? { amount: this.money(0), latePaymentCharge: this.money(0), paymentMode: 'CASH' } : {}),
    };

    return this.prisma.$transaction(async (tx) => {
      if (existing.type === MoneyFlowType.SEND && existing.loanAccountId) {
        await tx.loanAccount.update({
          where: { id: existing.loanAccountId },
          data: {
            ...(dto.amount !== undefined ? { principalAmount: this.money(amount) } : {}),
            ...(dto.totalReceivable !== undefined ? { totalReceivable: this.money(dto.totalReceivable) } : {}),
            ...(dto.dailyInstallment !== undefined ? { dailyInstallment: this.money(dto.dailyInstallment) } : {}),
            ...(dto.totalDays !== undefined ? { totalDays: dto.totalDays } : {}),
            ...(dto.entryDate ? { startDate: new Date(dto.entryDate) } : {}),
            ...(dto.notes !== undefined ? { notes: dto.notes } : {}),
          },
        });
      }
      const updated = await tx.moneyTransaction.update({ where: { id }, data: transactionData });
      if (updated.type === 'RECEIVE' && updated.status === 'COMPLETED') await this.refreshLoanStatus(tx, updated.loanAccountId);
      return updated;
    });
  }

  private async recalculateSubmittedCloses(managerId: number, inputDate: string | Date, marketId: number) {
    const { start, end } = this.dayRange(inputDate);
    const closes = await this.prisma.dayClose.findMany({
      where: {
        managerId,
        OR: [{ marketId }, { marketId: null }],
        closeDate: { gte: start, lte: end },
        status: { in: ['SUBMITTED', 'APPROVED'] },
      },
    });
    if (!closes.length) return [];
    const manager = await this.prisma.manager.findUnique({ where: { id: managerId } });
    if (!manager) return [];

    for (const close of closes) {
      const transactionScope: Prisma.MoneyTransactionWhereInput = {
        managerId,
        ...(close.marketId ? { marketId: close.marketId } : {}),
      };
      const expenseScope: Prisma.DailyExpenseWhereInput = {
        managerId,
        ...(close.marketId ? { marketId: close.marketId } : {}),
      };
      const movementScope = { managerId, ...(close.marketId ? { marketId: close.marketId } : {}) };
      const [priorSent, priorReceived, priorExpenses, sent, received, expenses, priorMovements, movements] = await Promise.all([
        this.prisma.moneyTransaction.aggregate({ where: { ...transactionScope, type: 'SEND', status: { not: 'CANCELLED' }, entryDate: { lt: start } }, _sum: { amount: true } }),
        this.prisma.moneyTransaction.aggregate({ where: { ...transactionScope, type: 'RECEIVE', isGap: false, status: 'COMPLETED', entryDate: { lt: start } }, _sum: { amount: true, latePaymentCharge: true } }),
        this.prisma.dailyExpense.aggregate({ where: { ...expenseScope, expenseDate: { lt: start } }, _sum: { amount: true } }),
        this.prisma.moneyTransaction.aggregate({ where: { ...transactionScope, type: 'SEND', status: { not: 'CANCELLED' }, entryDate: { gte: start, lte: end } }, _sum: { amount: true } }),
        this.prisma.moneyTransaction.aggregate({ where: { ...transactionScope, type: 'RECEIVE', isGap: false, status: 'COMPLETED', entryDate: { gte: start, lte: end } }, _sum: { amount: true, latePaymentCharge: true } }),
        this.prisma.dailyExpense.aggregate({ where: { ...expenseScope, expenseDate: { gte: start, lte: end } }, _sum: { amount: true } }),
        this.prisma.cashMovement.findMany({ where: { ...movementScope, movementDate: { lt: start } }, select: { type: true, amount: true } }),
        this.prisma.cashMovement.findMany({ where: { ...movementScope, movementDate: { gte: start, lte: end } }, select: { type: true, amount: true } }),
      ]);
      // Same cash-movement rule as day close submission.
      const movementNet = (items: Array<{ type: string; amount: unknown }>) =>
        items.reduce((sum, item) => sum + (['BANK_WITHDRAWAL', 'CASH_ADJUSTMENT_IN'].includes(item.type) ? Number(item.amount) : -Number(item.amount)), 0);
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
      await this.prisma.dayClose.update({
        where: { id: close.id },
        data: {
          openingCash: this.money(openingCash),
          sentAmount: this.money(sentAmount),
          receivedAmount: this.money(receivedAmount),
          expenseAmount: this.money(expenseAmount),
          cashMovementAmount: this.money(cashMovementAmount),
          handoverAmount: this.money(handoverAmount),
        },
      });
      await this.prisma.auditLog.create({
        data: {
          action: 'DAY_CLOSE_RECALCULATED_AFTER_APPROVED_EDIT',
          resource: 'DayClose',
          detail: `Day close ${close.id} recalculated after an admin-approved entry correction.`,
        },
      });
    }
    return closes;
  }
}
