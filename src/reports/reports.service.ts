import { Injectable } from '@nestjs/common';
import { INCLUDE_IMPORTED, PrismaService } from '../shared/prisma.service';
import { todayKey, startOfBusinessDay } from '../common/business-date';

@Injectable()
export class ReportsService {
  constructor(private readonly prisma: PrismaService) {}

  private async managerScope(user: any) {
    if (user?.role !== 'MANAGER') return null;
    return this.prisma.manager.findUnique({ where: { userId: user.id }, select: { id: true, branchId: true } });
  }

  async adminSummaryForUser(filters: { branchId?: string; marketId?: string; startDate?: string; endDate?: string }, user: any) {
    const manager = await this.managerScope(user);
    return this.adminSummary(manager ? { ...filters, branchId: String(manager.branchId) } : filters);
  }

  async branchMarketSummaryForUser(filters: { branchId?: string; marketId?: string; startDate?: string; endDate?: string }, user: any) {
    const manager = await this.managerScope(user);
    return this.branchMarketSummary(manager ? { ...filters, branchId: String(manager.branchId) } : filters);
  }

  async dailyAuditSummaryForUser(filters: { branchId?: string; managerId?: string; date?: string }, user: any) {
    const manager = await this.managerScope(user);
    return this.dailyAuditSummary(manager ? { ...filters, branchId: String(manager.branchId), managerId: String(manager.id) } : filters);
  }

  async dailyCashFlowForUser(filters: { branchId?: string; managerId?: string; date?: string }, user: any) {
    const manager = await this.managerScope(user);
    return this.dailyCashFlow(manager ? { ...filters, branchId: String(manager.branchId), managerId: String(manager.id) } : filters);
  }

  async managerDashboardForUser(managerId: number, user: any) {
    const manager = await this.managerScope(user);
    return this.managerDashboard(manager?.id || managerId);
  }

  private toNumber(value?: string) {
    const parsed = Number(value);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
  }

  private dateFilter(filters?: { startDate?: string; endDate?: string }) {
    if (!filters?.startDate && !filters?.endDate) return undefined;
    const endDate = filters?.endDate ? new Date(filters.endDate) : undefined;
    endDate?.setHours(23, 59, 59, 999);

    return {
      ...(filters.startDate ? { gte: startOfBusinessDay(filters.startDate) } : {}),
      ...(endDate ? { lte: endDate } : {}),
    };
  }

  private marketScope(filters?: { branchId?: string; marketId?: string }) {
    const branchId = this.toNumber(filters?.branchId);
    const marketId = this.toNumber(filters?.marketId);

    return {
      branchId,
      marketId,
      transaction: {
        ...(marketId ? { marketId } : {}),
        ...(!marketId && branchId ? { market: { branchId } } : {}),
      },
      shopOwner: {
        ...(marketId ? { marketId } : {}),
        ...(!marketId && branchId ? { market: { branchId } } : {}),
      },
      market: {
        ...(marketId ? { id: marketId } : {}),
        ...(!marketId && branchId ? { branchId } : {}),
      },
      expense: {
        ...(marketId ? { marketId } : {}),
        ...(!marketId && branchId ? { branchId } : {}),
      },
      branch: branchId ? { id: branchId } : {},
    };
  }

  async adminSummary(filters?: { branchId?: string; marketId?: string; startDate?: string; endDate?: string }) {
    const entryDate = this.dateFilter(filters);
    const scope = this.marketScope(filters);
    const transactionScope = scope.transaction;
    const expenseScope = scope.expense;
    const loanScope = Object.keys(scope.shopOwner).length ? { shopOwner: scope.shopOwner } : {};
    const rangeStart = filters?.startDate ? new Date(filters.startDate) : undefined;
    rangeStart?.setHours(0, 0, 0, 0);
    const priorDate = rangeStart ? { lt: rangeStart } : undefined;
    const [sent, received, expenses, lifetimeReceived, receivable, principal, openingCash, branches, markets, shopOwners, overdue, priorSent, priorReceived, priorExpenses] = await Promise.all([
      this.prisma.moneyTransaction.aggregate({ where: { type: 'SEND', status: { not: 'CANCELLED' }, ...transactionScope, ...(entryDate ? { entryDate } : {}) }, _sum: { amount: true } }),
      this.prisma.moneyTransaction.aggregate({ where: { type: 'RECEIVE', isGap: false, status: 'COMPLETED', ...transactionScope, ...(entryDate ? { entryDate } : {}) }, _sum: { amount: true, latePaymentCharge: true } }),
      this.prisma.dailyExpense.aggregate({ where: { ...expenseScope, ...(entryDate ? { expenseDate: entryDate } : {}) }, _sum: { amount: true } }),
      // Lifetime repayment (pending / profit) includes collections made before the app.
      this.prisma.moneyTransaction.aggregate({ where: { type: 'RECEIVE', isGap: false, status: 'COMPLETED', ...transactionScope, ...INCLUDE_IMPORTED }, _sum: { amount: true } }),
      this.prisma.loanAccount.aggregate({ where: loanScope, _sum: { totalReceivable: true } }),
      this.prisma.loanAccount.aggregate({ where: loanScope, _sum: { principalAmount: true } }),
      this.prisma.manager.aggregate({ where: scope.branchId ? { branchId: scope.branchId } : {}, _sum: { openingCash: true } }),
      this.prisma.branch.count({ where: { isActive: true, ...scope.branch } }),
      this.prisma.market.count({ where: { isActive: true, ...scope.market } }),
      this.prisma.shopOwner.count({ where: { isActive: true, ...scope.shopOwner } }),
      this.prisma.moneyTransaction.count({ where: { type: 'RECEIVE', status: 'PENDING', ...transactionScope } }),
      this.prisma.moneyTransaction.aggregate({ where: { type: 'SEND', status: { not: 'CANCELLED' }, ...transactionScope, ...(priorDate ? { entryDate: priorDate } : { id: -1 }) }, _sum: { amount: true } }),
      this.prisma.moneyTransaction.aggregate({ where: { type: 'RECEIVE', isGap: false, status: 'COMPLETED', ...transactionScope, ...(priorDate ? { entryDate: priorDate } : { id: -1 }) }, _sum: { amount: true, latePaymentCharge: true } }),
      this.prisma.dailyExpense.aggregate({ where: { ...expenseScope, ...(priorDate ? { expenseDate: priorDate } : { id: -1 }) }, _sum: { amount: true } }),
    ]);

    const rolledOpeningCash = Number(openingCash._sum.openingCash || 0)
      - Number(priorSent._sum.amount || 0)
      + Number(priorReceived._sum.amount || 0)
      + Number(priorReceived._sum.latePaymentCharge || 0)
      - Number(priorExpenses._sum.amount || 0);

    return {
      totalGiven: sent._sum.amount || 0,
      totalCollection: Number(received._sum.amount || 0) + Number(received._sum.latePaymentCharge || 0),
      totalExpenses: expenses._sum.amount || 0,
      principalGiven: principal._sum.principalAmount || sent._sum.amount || 0,
      totalReceivable: receivable._sum.totalReceivable || sent._sum.amount || 0,
      expectedProfit: Math.max(Number(receivable._sum.totalReceivable || 0) - Number(principal._sum.principalAmount || sent._sum.amount || 0), 0),
      realizedProfit: Math.max(Number(lifetimeReceived._sum.amount || 0) - Number(principal._sum.principalAmount || sent._sum.amount || 0), 0),
      totalPending: Math.max(Number(receivable._sum.totalReceivable || sent._sum.amount || 0) - Number(lifetimeReceived._sum.amount || 0), 0),
      openingCash: rolledOpeningCash,
      cashInHand: rolledOpeningCash - Number(sent._sum.amount || 0) + Number(received._sum.amount || 0) + Number(received._sum.latePaymentCharge || 0) - Number(expenses._sum.amount || 0),
      activeBranches: branches,
      activeMarkets: markets,
      activeShopOwners: shopOwners,
      pendingCollections: overdue,
      branchId: filters?.branchId,
      marketId: filters?.marketId,
      startDate: filters?.startDate,
      endDate: filters?.endDate,
    };
  }

  /**
   * Money in the market: running loans per branch and market, including loans that were
   * already running before the app (opening balance) and what was collected before the app.
   * Lifetime loan figures only; daily cash books are separate and start on the go-live day.
   */
  async portfolio(filters: { branchId?: string }, user: any) {
    const role = String(user?.role?.name || user?.role || '');
    const manager = role === 'MANAGER' ? await this.prisma.manager.findFirst({ where: { userId: user.id }, select: { id: true } }) : null;
    const loans = await this.prisma.loanAccount.findMany({
      where: {
        status: 'ACTIVE',
        shopOwner: {
          ...(manager ? { managerId: manager.id } : {}),
          ...(filters.branchId ? { market: { branchId: Number(filters.branchId) } } : {}),
        },
      },
      select: {
        id: true, principalAmount: true, totalReceivable: true, importedAt: true, overdueAmount: true, assetClass: true,
        shopOwner: { select: { market: { select: { id: true, name: true, branch: { select: { id: true, name: true } } } } } },
      },
    });
    const sums = loans.length
      ? await this.prisma.moneyTransaction.groupBy({
          by: ['loanAccountId', 'isImported'],
          where: { type: 'RECEIVE', isGap: false, status: 'COMPLETED', loanAccountId: { in: loans.map((loan) => loan.id) }, ...INCLUDE_IMPORTED },
          _sum: { amount: true },
        })
      : [];
    const round = (value: number) => Math.round(value * 100) / 100;
    const blank = () => ({ runningLoans: 0, beforeAppLoans: 0, given: 0, repayable: 0, collected: 0, collectedBeforeApp: 0, outstanding: 0, outstandingBeforeAppLoans: 0, overdue: 0, npaLoans: 0 });
    const markets = new Map<number, ReturnType<typeof blank> & { marketId: number; marketName: string; branchId: number; branchName: string }>();
    const totals = blank();
    for (const loan of loans) {
      const market = loan.shopOwner.market;
      const row = markets.get(market.id) ?? { ...blank(), marketId: market.id, marketName: market.name, branchId: market.branch.id, branchName: market.branch.name };
      const collected = sums.filter((item) => item.loanAccountId === loan.id).reduce((sum, item) => sum + Number(item._sum.amount || 0), 0);
      const before = sums.filter((item) => item.loanAccountId === loan.id && item.isImported).reduce((sum, item) => sum + Number(item._sum.amount || 0), 0);
      const outstanding = Math.max(0, Number(loan.totalReceivable || 0) - collected);
      for (const target of [row, totals]) {
        target.runningLoans += 1;
        target.given += Number(loan.principalAmount || 0);
        target.repayable += Number(loan.totalReceivable || 0);
        target.collected += collected;
        target.collectedBeforeApp += before;
        target.outstanding += outstanding;
        target.overdue += Number(loan.overdueAmount || 0);
        if (loan.importedAt) { target.beforeAppLoans += 1; target.outstandingBeforeAppLoans += outstanding; }
        if (loan.assetClass === 'NPA') target.npaLoans += 1;
      }
      markets.set(market.id, row);
    }
    const tidy = <T extends Record<string, any>>(row: T) => Object.fromEntries(Object.entries(row).map(([k, v]) => [k, typeof v === 'number' && !['runningLoans', 'beforeAppLoans', 'npaLoans', 'marketId', 'branchId'].includes(k) ? round(v) : v])) as T;
    return {
      totals: tidy(totals),
      markets: [...markets.values()].map(tidy).sort((a, b) => a.branchName.localeCompare(b.branchName) || a.marketName.localeCompare(b.marketName)),
    };
  }

  async dailyCashFlow(filters?: { branchId?: string; managerId?: string; date?: string }) {
    const date = filters?.date || todayKey();
    const start = new Date(date);
    start.setHours(0, 0, 0, 0);
    const end = new Date(start);
    end.setHours(23, 59, 59, 999);
    const managers = await this.prisma.manager.findMany({
      where: {
        ...(filters?.managerId ? { id: Number(filters.managerId) } : {}),
        ...(filters?.branchId ? { branchId: Number(filters.branchId) } : {}),
      },
      include: { user: true, branch: true },
    });

    const rows = await Promise.all(managers.map(async (manager) => {
      const base = Number(manager.openingCash || 0);
      const common = { managerId: manager.id };
      const [priorSent, priorReceived, priorExpenses, sent, received, expenses, close, priorMovements, movements] = await Promise.all([
        this.prisma.moneyTransaction.aggregate({ where: { ...common, type: 'SEND', status: { not: 'CANCELLED' }, entryDate: { lt: start } }, _sum: { amount: true } }),
        this.prisma.moneyTransaction.aggregate({ where: { ...common, type: 'RECEIVE', isGap: false, status: 'COMPLETED', entryDate: { lt: start } }, _sum: { amount: true, latePaymentCharge: true } }),
        this.prisma.dailyExpense.aggregate({ where: { ...common, expenseDate: { lt: start } }, _sum: { amount: true } }),
        this.prisma.moneyTransaction.aggregate({ where: { ...common, type: 'SEND', status: { not: 'CANCELLED' }, entryDate: { gte: start, lte: end } }, _sum: { amount: true } }),
        this.prisma.moneyTransaction.aggregate({ where: { ...common, type: 'RECEIVE', isGap: false, status: 'COMPLETED', entryDate: { gte: start, lte: end } }, _sum: { amount: true, latePaymentCharge: true } }),
        this.prisma.dailyExpense.aggregate({ where: { ...common, expenseDate: { gte: start, lte: end } }, _sum: { amount: true } }),
        this.prisma.dayClose.findFirst({ where: { ...common, marketId: null, closeDate: { gte: start, lte: end } }, orderBy: { updatedAt: 'desc' } }),
        this.prisma.cashMovement.findMany({ where: { ...common, movementDate: { lt: start } }, select: { type: true, amount: true } }),
        this.prisma.cashMovement.findMany({ where: { ...common, movementDate: { gte: start, lte: end } }, select: { type: true, amount: true } }),
      ]);
      // Same rule as day close: withdrawals / adjustments in add cash, deposits / adjustments out remove it.
      const movementNet = (items: Array<{ type: string; amount: unknown }>) =>
        items.reduce((sum, item) => sum + (['BANK_WITHDRAWAL', 'CASH_ADJUSTMENT_IN'].includes(item.type) ? Number(item.amount) : -Number(item.amount)), 0);
      const openingCash = base
        - Number(priorSent._sum.amount || 0)
        + Number(priorReceived._sum.amount || 0)
        + Number(priorReceived._sum.latePaymentCharge || 0)
        - Number(priorExpenses._sum.amount || 0)
        + movementNet(priorMovements);
      const sentAmount = Number(sent._sum.amount || 0);
      const receivedAmount = Number(received._sum.amount || 0) + Number(received._sum.latePaymentCharge || 0);
      const expenseAmount = Number(expenses._sum.amount || 0);
      const cashMovementAmount = movementNet(movements);
      const closingCash = openingCash - sentAmount + receivedAmount - expenseAmount + cashMovementAmount;
      return {
        managerId: manager.id,
        managerName: manager.user.fullName,
        branchId: manager.branchId,
        branchName: manager.branch.name,
        date,
        openingCash,
        sentAmount,
        receivedAmount,
        expenseAmount,
        cashMovementAmount,
        closingCash,
        dayCloseId: close?.id,
        dayCloseStatus: close?.status || 'OPEN',
        recordedClosingCash: close ? Number(close.handoverAmount) : null,
        difference: close ? Number(close.handoverAmount) - closingCash : 0,
      };
    }));

    return {
      date,
      openingCash: rows.reduce((sum, row) => sum + row.openingCash, 0),
      sentAmount: rows.reduce((sum, row) => sum + row.sentAmount, 0),
      receivedAmount: rows.reduce((sum, row) => sum + row.receivedAmount, 0),
      expenseAmount: rows.reduce((sum, row) => sum + row.expenseAmount, 0),
      cashMovementAmount: rows.reduce((sum, row) => sum + row.cashMovementAmount, 0),
      closingCash: rows.reduce((sum, row) => sum + row.closingCash, 0),
      rows,
    };
  }

  async branchMarketSummary(filters?: { branchId?: string; marketId?: string; startDate?: string; endDate?: string }) {
    const entryDate = this.dateFilter(filters);
    const scope = this.marketScope(filters);
    const branches = await this.prisma.branch.findMany({
      where: scope.branch,
      include: {
        markets: {
          where: scope.market,
          include: {
            shopOwners: {
              include: {
                manager: { include: { user: true } },
                // Only loanAccounts[0] is read below; loading every loan pulled every
                // transaction of every renewed loan. id asc = the same loan as before.
                loanAccounts: { orderBy: { id: 'asc' }, take: 1, include: { transactions: { include: { agent: { include: { user: true } } } } } },
              },
            },
            // Cash figures exclude opening-balance (before the app) entries.
            moneyTransactions: { where: { isImported: false, ...(entryDate ? { entryDate } : {}) } },
            expenses: entryDate ? { where: { expenseDate: entryDate }, include: { manager: { include: { user: true } } } } : { include: { manager: { include: { user: true } } } },
          },
        },
        managers: { include: { user: true } },
        admin: { select: { id: true, fullName: true, email: true } },
      },
      orderBy: { name: 'asc' },
    });
    const rolledCash = filters?.startDate ? await this.dailyCashFlow({
      ...(filters.branchId ? { branchId: filters.branchId } : {}),
      date: filters.startDate,
    }) : null;

    return branches.map((branch) => {
      const markets = branch.markets.map((market) => {
        const customers = market.shopOwners.map((owner) => {
          const loan = owner.loanAccounts[0];
          const allTransactions = loan?.transactions || [];
          // Period figures (collected/given today or in a range) = real cash only; lifetime includes before-app history.
          const cashTransactions = allTransactions.filter((entry) => !entry.isImported);
          const transactions = entryDate ? cashTransactions.filter((entry) => {
            const date = entry.entryDate.getTime();
            const start = filters?.startDate ? new Date(filters.startDate).getTime() : Number.NEGATIVE_INFINITY;
            const end = filters?.endDate ? new Date(filters.endDate).getTime() : Number.POSITIVE_INFINITY;
            return date >= start && date <= end;
          }) : cashTransactions;
          // Installments only: late charges are extra and do not reduce the loan balance.
          const lifetimeCollected = allTransactions.filter((entry) => entry.type === 'RECEIVE' && !entry.isGap && entry.status === 'COMPLETED').reduce((sum, entry) => sum + Number(entry.amount), 0);
          const disbursed = transactions.filter((entry) => entry.type === 'SEND' && entry.status !== 'CANCELLED').reduce((sum, entry) => sum + Number(entry.amount), 0);
          const collected = transactions.filter((entry) => entry.type === 'RECEIVE' && !entry.isGap && entry.status === 'COMPLETED').reduce((sum, entry) => sum + Number(entry.amount) + Number(entry.latePaymentCharge || 0), 0);
          const gapDays = transactions.filter((entry) => entry.type === 'RECEIVE' && entry.isGap).length;
          const paidDays = transactions.filter((entry) => entry.type === 'RECEIVE' && !entry.isGap).length;
          const receivable = Number(loan?.totalReceivable || disbursed || 0);
          const lastCollection = transactions
            .filter((entry) => entry.type === 'RECEIVE' && !entry.isGap)
            .sort((a, b) => b.entryDate.getTime() - a.entryDate.getTime())[0];
          const lastGap = transactions
            .filter((entry) => entry.type === 'RECEIVE' && entry.isGap)
            .sort((a, b) => b.entryDate.getTime() - a.entryDate.getTime())[0];
          // Loan progress counts every recorded day, including before the app.
          const recordedDays = allTransactions.filter((entry) => entry.type === 'RECEIVE' && entry.status !== 'CANCELLED').length;
          const nextCollectionDay = Math.min(recordedDays + 1, loan?.totalDays || 0);
          const recentTransactions = transactions
            .slice()
            .sort((a, b) => b.entryDate.getTime() - a.entryDate.getTime())
            .slice(0, 5)
            .map((entry) => ({
              id: entry.id,
              transactionNo: entry.transactionNo,
              type: entry.type,
              amount: Number(entry.amount),
              latePaymentCharge: Number(entry.latePaymentCharge || 0),
              isGap: entry.isGap,
              collectionDay: entry.collectionDay,
              entryDate: entry.entryDate,
              paymentMode: entry.paymentMode,
              agentName: entry.agent?.user.fullName,
              notes: entry.notes,
            }));

          return {
            id: owner.id,
            customerCode: owner.customerCode,
            customerName: owner.fullName,
            shopName: owner.shopName,
            phone: owner.phone,
            address: owner.address,
            managerName: owner.manager?.user.fullName,
            accountNo: loan?.accountNo,
            loanStatus: loan?.status,
            totalDays: loan?.totalDays || 0,
            paidDays,
            gapDays,
            remainingDays: Math.max((loan?.totalDays || 0) - recordedDays, 0),
            nextCollectionDay,
            distributedAmount: disbursed,
            totalReceivable: receivable,
            totalCollected: collected,
            pendingAmount: Math.max(receivable - lifetimeCollected, 0),
            dailyInstallment: Number(loan?.dailyInstallment || 0),
            progressPercent: receivable ? Math.min((collected / receivable) * 100, 100) : 0,
            lastCollectionDate: lastCollection?.entryDate,
            lastCollectionAmount: lastCollection ? Number(lastCollection.amount) : 0,
            lastGapDate: lastGap?.entryDate,
            lastGapReason: lastGap?.notes,
            recentTransactions,
          };
        });

        const totalGiven = customers.reduce((sum, customer) => sum + customer.distributedAmount, 0);
        const totalReceivable = customers.reduce((sum, customer) => sum + customer.totalReceivable, 0);
        const totalCollection = customers.reduce((sum, customer) => sum + customer.totalCollected, 0);
        const pending = customers.reduce((sum, customer) => sum + customer.pendingAmount, 0);
        const activeLoans = customers.filter((customer) => customer.loanStatus === 'ACTIVE').length;
        const totalGapDays = customers.reduce((sum, customer) => sum + customer.gapDays, 0);
        const managerMap = new Map<number, { id: number; name: string; email: string; phone?: string }>();
        market.shopOwners.forEach((owner) => {
          if (!owner.manager) return;
          managerMap.set(owner.manager.id, {
            id: owner.manager.id,
            name: owner.manager.user.fullName,
            email: owner.manager.user.email,
            phone: owner.manager.user.phone || undefined,
          });
        });
        const expenses = (Array.isArray((market as any).expenses) ? (market as any).expenses : []) as Array<{
          id: number;
          category: string;
          amount: unknown;
          expenseDate: Date;
          paidTo: string | null;
          notes: string | null;
          manager?: { user?: { fullName?: string } };
        }>;
        const todayExpenses = expenses.reduce((sum: number, entry) => sum + Number(entry.amount), 0);
        const expenseDetails = expenses.map((entry) => ({
          id: entry.id,
          category: entry.category,
          amount: Number(entry.amount),
          expenseDate: entry.expenseDate,
          paidTo: entry.paidTo,
          notes: entry.notes,
          managerName: entry.manager?.user?.fullName,
        }));

        return {
          id: market.id,
          name: market.name,
          shops: customers.length,
          activeLoans,
          totalGapDays,
          totalGiven,
          totalReceivable,
          totalCollection,
          pending,
          todayExpenses,
          remainingBalance: totalCollection + pending - todayExpenses,
          expenseDetails,
          managers: Array.from(managerMap.values()),
          collectionPercent: totalReceivable ? Math.min((totalCollection / totalReceivable) * 100, 100) : 0,
          customers,
        };
      });

      const totalGiven = markets.reduce((sum, market) => sum + market.totalGiven, 0);
      const totalReceivable = markets.reduce((sum, market) => sum + market.totalReceivable, 0);
      const totalCollection = markets.reduce((sum, market) => sum + market.totalCollection, 0);
      const pending = markets.reduce((sum, market) => sum + market.pending, 0);
      const todayExpenses = markets.reduce((sum, market) => sum + market.todayExpenses, 0);
      const branchCashRows = rolledCash?.rows.filter((row) => row.branchId === branch.id) || [];
      const openingCash = branchCashRows.length
        ? branchCashRows.reduce((sum, row) => sum + row.openingCash, 0)
        : branch.managers.reduce((sum, manager) => sum + Number(manager.openingCash || 0), 0);

      return {
        id: branch.id,
        name: branch.name,
        code: branch.code,
        region: branch.region,
        address: branch.address,
        phone: branch.phone,
        admin: branch.admin,
        adminId: branch.adminId,
        activeMarkets: markets.length,
        activeCustomers: markets.reduce((sum, market) => sum + market.shops, 0),
        totalGapDays: markets.reduce((sum, market) => sum + market.totalGapDays, 0),
        collectionPercent: totalReceivable ? Math.min((totalCollection / totalReceivable) * 100, 100) : 0,
        managers: branch.managers.map((manager) => ({
          id: manager.id,
          name: manager.user.fullName,
          email: manager.user.email,
          phone: manager.user.phone,
          openingCash: Number(manager.openingCash || 0),
        })),
        openingCash,
        cashInHand: openingCash - totalGiven + totalCollection - todayExpenses,
        totalGiven,
        totalReceivable,
        totalCollection,
        todayExpenses,
        remainingBalance: totalCollection + pending - todayExpenses,
        pending,
        markets,
      };
    });
  }

  async dailyAuditSummary(filters?: { branchId?: string; managerId?: string; date?: string }) {
    const date = filters?.date || todayKey();
    const start = new Date(date);
    start.setHours(0, 0, 0, 0);
    const end = new Date(start);
    end.setHours(23, 59, 59, 999);
    const scope = {
      ...(filters?.managerId ? { managerId: Number(filters.managerId) } : {}),
      ...(filters?.branchId ? { market: { branchId: Number(filters.branchId) } } : {}),
      entryDate: { gte: start, lte: end },
    };
    const [sent, received, gaps, pendingAgent, expenses, dayCloses] = await Promise.all([
      this.prisma.moneyTransaction.aggregate({ where: { ...scope, type: 'SEND' }, _sum: { amount: true }, _count: true }),
      this.prisma.moneyTransaction.aggregate({ where: { ...scope, type: 'RECEIVE', isGap: false, status: 'COMPLETED' }, _sum: { amount: true, latePaymentCharge: true }, _count: true }),
      this.prisma.moneyTransaction.count({ where: { ...scope, type: 'RECEIVE', isGap: true } }),
      this.prisma.moneyTransaction.count({ where: { ...scope, type: 'RECEIVE', status: 'PENDING', agentId: { not: null } } }),
      this.prisma.dailyExpense.aggregate({
        where: {
          ...(filters?.managerId ? { managerId: Number(filters.managerId) } : {}),
          ...(filters?.branchId ? { branchId: Number(filters.branchId) } : {}),
          expenseDate: { gte: start, lte: end },
        },
        _sum: { amount: true },
        _count: true,
      }),
      this.prisma.dayClose.findMany({
        where: {
          ...(filters?.managerId ? { managerId: Number(filters.managerId) } : {}),
          ...(filters?.branchId ? { branchId: Number(filters.branchId) } : {}),
          closeDate: { gte: start, lte: end },
        },
        include: { manager: { include: { user: true } }, branch: true, market: true },
      }),
    ]);
    return {
      date,
      sentAmount: sent._sum.amount || 0,
      sentEntries: sent._count,
      receivedAmount: Number(received._sum.amount || 0) + Number(received._sum.latePaymentCharge || 0),
      receivedEntries: received._count,
      gapEntries: gaps,
      pendingAgentVerifications: pendingAgent,
      expenseAmount: expenses._sum.amount || 0,
      expenseEntries: expenses._count,
      dayCloses,
      openDayCloseCount: dayCloses.filter((close) => close.status !== 'APPROVED').length,
    };
  }

  async managerDashboard(managerId: number) {
    const manager = await this.prisma.manager.findUnique({
      where: { id: managerId },
      include: {
        user: true,
        branch: true,
        shopOwners: {
          include: {
            market: true,
            loanAccounts: true,
          },
        },
        moneyTransactions: {
          orderBy: { entryDate: 'desc' },
          take: 20,
          include: { shopOwner: true, market: true },
        },
        dayCloses: { orderBy: { closeDate: 'desc' }, take: 5 },
      },
    });
    if (!manager) return manager;
    // The app only needs each customer's latest entry date (overdue buckets). A nested
    // `take: 5` include is applied in memory by Prisma, i.e. it loaded every transaction
    // of every customer. Same rows as before: nested includes are not filtered, so
    // opening-balance entries count too.
    const latest = await this.prisma.moneyTransaction.groupBy({
      by: ['shopOwnerId'],
      where: { shopOwnerId: { in: manager.shopOwners.map((owner) => owner.id) }, ...INCLUDE_IMPORTED },
      _max: { entryDate: true },
    });
    const lastDate = new Map(latest.map((row) => [row.shopOwnerId, row._max.entryDate]));
    return {
      ...manager,
      // Same field and shape as before, so installed app versions keep working.
      shopOwners: manager.shopOwners.map((owner) => {
        const entryDate = lastDate.get(owner.id);
        return { ...owner, moneyTransactions: entryDate ? [{ entryDate }] : [] };
      }),
    };
  }

  /** Lifetime money totals per market for one manager (sums and counts, no rows). */
  async marketTotalsForUser(managerId: number | undefined, user: any) {
    const manager = await this.managerScope(user);
    const id = manager?.id ?? managerId;
    const groups = await this.prisma.moneyTransaction.groupBy({
      by: ['marketId', 'type', 'isGap', 'status'],
      where: id ? { managerId: id } : {},
      _count: { _all: true },
      _sum: { amount: true, latePaymentCharge: true },
    });
    return groups.map((row) => ({
      marketId: row.marketId,
      type: row.type,
      isGap: row.isGap,
      status: row.status,
      count: row._count._all,
      amount: Number(row._sum.amount || 0),
      latePaymentCharge: Number(row._sum.latePaymentCharge || 0),
    }));
  }
}
