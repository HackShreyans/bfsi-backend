import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../shared/prisma.service';
import { assertNotFutureDate, startOfBusinessDay, addDaysToKey, businessDateKey, inputDateKey, todayKey } from '../common/business-date';

@Injectable()
export class CashHandoversService {
  constructor(private readonly prisma: PrismaService) {}

  private money(value: number) {
    return Number(value || 0).toFixed(2);
  }

  private dayRange(input: string) {
    const start = new Date(input);
    start.setHours(0, 0, 0, 0);
    const end = new Date(start);
    end.setHours(23, 59, 59, 999);
    return { start, end };
  }

  private include = {
    agent: { include: { user: true, market: true } },
    manager: { include: { user: true } },
    market: true,
    agentUser: true,
    verifiedBy: true,
  };

  private async ensureDayNotFinalized(managerId: number, handoverDate: string | Date, marketId?: number | null) {
    const { start, end } = this.dayRange(new Date(handoverDate).toISOString());
    const close = await this.prisma.dayClose.findFirst({
      where: {
        managerId,
        OR: marketId ? [{ marketId }, { marketId: null }] : [{ marketId: null }],
        closeDate: { gte: start, lte: end },
        status: { in: ['SUBMITTED', 'APPROVED'] },
      },
    });
    if (close) throw new BadRequestException('Final day close is already submitted. Cash handover is locked; use an admin-approved correction request.');
  }

  async list(query: { managerId?: string; agentId?: string; startDate?: string; endDate?: string }, user: any) {
    const where: Prisma.AgentCashHandoverWhereInput = {};
    if (query.managerId) where.managerId = Number(query.managerId);
    if (query.agentId) where.agentId = Number(query.agentId);
    if (query.startDate || query.endDate) {
      const endDate = query.endDate ? new Date(query.endDate) : undefined;
      endDate?.setHours(23, 59, 59, 999);
      where.handoverDate = {
        ...(query.startDate ? { gte: startOfBusinessDay(query.startDate) } : {}),
        ...(endDate ? { lte: endDate } : {}),
      };
    }

    const role = user.role?.name || user.role;
    if (role === 'AGENT') {
      const agent = await this.prisma.agent.findFirst({ where: { userId: user.id, isActive: true } });
      if (!agent) return [];
      where.agentId = agent.id;
      where.managerId = agent.managerId;
    } else if (role === 'MANAGER') {
      const manager = await this.prisma.manager.findUnique({ where: { userId: user.id }, select: { id: true } });
      if (!manager) return [];
      // Never trust managerId/agentId query parameters to define a manager's
      // visibility. The authenticated manager is the source of truth.
      where.managerId = manager.id;
      if (query.agentId) {
        const ownedAgent = await this.prisma.agent.findFirst({
          where: { id: Number(query.agentId), managerId: manager.id },
          select: { id: true },
        });
        where.agentId = ownedAgent?.id ?? -1;
      }
    }

    return this.prisma.agentCashHandover.findMany({ where, orderBy: { handoverDate: 'desc' }, include: this.include });
  }

  /** Cash an agent must hand over for a day: all collections + late charges (pending or verified). */
  private async agentCollectedTotal(agentId: number, start: Date, end: Date) {
    const collected = await this.prisma.moneyTransaction.aggregate({
      where: { agentId, type: 'RECEIVE', isGap: false, status: { in: ['PENDING', 'COMPLETED'] }, entryDate: { gte: start, lte: end } },
      _sum: { amount: true, latePaymentCharge: true },
    });
    const installments = Number(collected._sum.amount || 0);
    const lateCharges = Number(collected._sum.latePaymentCharge || 0);
    return { installments, lateCharges, total: Math.round((installments + lateCharges) * 100) / 100 };
  }

  async submit(body: { submittedAmount: number; handoverDate: string; notes?: string }, user: any) {
    assertNotFutureDate(body.handoverDate, 'Handover date');
    const agent = await this.prisma.agent.findFirst({ where: { userId: user.id, isActive: true }, include: { user: true, market: true, manager: { include: { user: true } } } });
    if (!agent) throw new BadRequestException('Agent account is not active.');
    const { start, end } = this.dayRange(body.handoverDate);
    const existingHandover = await this.prisma.agentCashHandover.findFirst({
      where: { agentId: agent.id, handoverDate: { gte: start, lte: end } },
    });
    if (existingHandover && existingHandover.status !== 'REJECTED') {
      throw new BadRequestException('Cash handover already submitted for this date. It cannot be submitted again.');
    }
    const due = await this.agentCollectedTotal(agent.id, start, end);
    const expectedAmount = due.total;
    const submittedAmount = Math.round(Number(body.submittedAmount || 0) * 100) / 100;
    // Cash handed over must match what was collected, to the paisa.
    if (Math.abs(submittedAmount - expectedAmount) > 0.005) {
      throw new BadRequestException(
        `Handover must equal today's collections: ${this.money(expectedAmount)} (installments ${this.money(due.installments)} + late charges ${this.money(due.lateCharges)}). You entered ${this.money(submittedAmount)}.`,
      );
    }
    const data = {
      managerId: agent.managerId,
      marketId: agent.marketId,
      agentUserId: user.id,
      expectedAmount: this.money(expectedAmount),
      submittedAmount: this.money(submittedAmount),
      difference: this.money(0),
      notes: body.notes,
    };
    // After a rejection the agent resubmits on the same record (one handover per agent per day).
    const handover = existingHandover
      ? await this.prisma.agentCashHandover.update({
          where: { id: existingHandover.id },
          data: { ...data, status: 'SUBMITTED', verifiedAmount: null, verifiedById: null, verifiedAt: null },
          include: this.include,
        })
      : await this.prisma.agentCashHandover.create({
          data: { ...data, agentId: agent.id, handoverDate: start },
          include: this.include,
        });
    await this.prisma.notification.create({
      data: {
        userId: agent.manager.userId,
        title: 'Cash handover submitted',
        message: `${agent.user.fullName} submitted ${this.money(submittedAmount)} cash handover.`,
        meta: { handoverId: handover.id, agentId: agent.id },
      },
    });
    return handover;
  }

  async verify(id: number, body: { verifiedAmount: number; notes?: string }, user: any) {
    const handover = await this.prisma.agentCashHandover.findUnique({ where: { id }, include: this.include });
    if (!handover) throw new NotFoundException('Cash handover not found.');
    if (handover.status !== 'SUBMITTED') throw new BadRequestException(`Cash handover is already ${handover.status.toLowerCase()}.`);
    const manager = await this.prisma.manager.findFirst({ where: { userId: user.id } });
    if (!manager || manager.id !== handover.managerId) throw new BadRequestException('Only assigned manager can verify this handover.');
    await this.ensureDayNotFinalized(handover.managerId, handover.handoverDate, handover.marketId);
    const submitted = Number(handover.submittedAmount || 0);
    const verifiedAmount = body.verifiedAmount === undefined || body.verifiedAmount === null ? submitted : Math.round(Number(body.verifiedAmount) * 100) / 100;
    // Collections may have been corrected after the handover: it must still match.
    const { start, end } = this.dayRange(new Date(handover.handoverDate).toISOString());
    const current = await this.agentCollectedTotal(handover.agentId, start, end);
    if (Math.abs(current.total - submitted) > 0.005) {
      throw new BadRequestException(`Collections changed after this handover (now ${this.money(current.total)}, handover ${this.money(submitted)}). Reject it so the agent resubmits the correct amount.`);
    }
    if (Math.abs(verifiedAmount - submitted) > 0.005) {
      throw new BadRequestException(`Cash counted ${this.money(verifiedAmount)} does not match the handover ${this.money(submitted)}. Reject the handover and resolve the difference with the agent.`);
    }
    const updated = await this.prisma.agentCashHandover.update({
      where: { id },
      data: {
        verifiedAmount: this.money(verifiedAmount),
        difference: this.money(Number(handover.expectedAmount || 0) - verifiedAmount),
        status: 'VERIFIED',
        verifiedById: user.id,
        verifiedAt: new Date(),
        notes: body.notes || handover.notes,
      },
      include: this.include,
    });
    if (handover.agentUserId) {
      await this.prisma.notification.create({
        data: {
          userId: handover.agentUserId,
          title: 'Cash handover verified',
          message: `Manager verified ${this.money(verifiedAmount)} cash handover.`,
          meta: { handoverId: id },
        },
      });
    }
    return updated;
  }

  async reject(id: number, body: { notes?: string }, user: any) {
    const handover = await this.prisma.agentCashHandover.findUnique({ where: { id }, include: this.include });
    if (!handover) throw new NotFoundException('Cash handover not found.');
    if (handover.status !== 'SUBMITTED') throw new BadRequestException(`Cash handover is already ${handover.status.toLowerCase()}.`);
    const manager = await this.prisma.manager.findFirst({ where: { userId: user.id } });
    if (!manager || manager.id !== handover.managerId) throw new BadRequestException('Only assigned manager can reject this handover.');
    await this.ensureDayNotFinalized(handover.managerId, handover.handoverDate, handover.marketId);
    return this.prisma.agentCashHandover.update({
      where: { id },
      data: {
        status: 'REJECTED',
        verifiedById: user.id,
        verifiedAt: new Date(),
        notes: body.notes || handover.notes,
        // History survives resubmission, so head office can see repeated mismatches.
        rejectionCount: { increment: 1 },
        lastRejectionNote: (body.notes || 'Cash did not match').slice(0, 190),
      },
      include: this.include,
    }).then(async (updated) => {
      await this.prisma.auditLog.create({
        data: {
          userId: user.id,
          action: 'CASH_HANDOVER_REJECTED',
          resource: 'AgentCashHandover',
          detail: `Rejected handover ${handover.id} of ${handover.agent?.user?.fullName || 'agent'} (${this.money(Number(handover.submittedAmount || 0))}): ${body.notes || 'cash did not match'}`,
        },
      });
      return updated;
    });
  }

  /**
   * Head-office cash control per agent for a date range: cash collected vs cash the
   * manager verified, unmatched cash, days needing attention and rejection history.
   */
  async summary(user: any, query: { startDate?: string; endDate?: string; branchId?: string | number }) {
    const role = String(user?.role?.name || user?.role || '');
    let managerId: number | undefined;
    if (role === 'MANAGER') {
      const manager = await this.prisma.manager.findFirst({ where: { userId: user.id }, select: { id: true } });
      if (!manager) throw new NotFoundException('Manager profile not found.');
      managerId = manager.id;
    }
    const endKey = query.endDate ? inputDateKey(query.endDate) : todayKey();
    const startKey = query.startDate ? inputDateKey(query.startDate) : addDaysToKey(endKey, -29);
    const start = startOfBusinessDay(startKey);
    const end = startOfBusinessDay(endKey);
    end.setHours(23, 59, 59, 999);
    const branchId = query.branchId ? Number(query.branchId) : undefined;
    const scope = { ...(managerId ? { managerId } : {}), ...(branchId ? { manager: { branchId } } : {}) };

    const [cash, handovers] = await Promise.all([
      this.prisma.moneyTransaction.groupBy({
        by: ['agentId', 'entryDate'],
        where: { ...scope, type: 'RECEIVE', isGap: false, agentId: { not: null }, status: { in: ['PENDING', 'COMPLETED'] }, entryDate: { gte: start, lte: end } },
        _sum: { amount: true, latePaymentCharge: true },
      }),
      this.prisma.agentCashHandover.findMany({
        where: { ...scope, handoverDate: { gte: start, lte: end } },
        select: { agentId: true, handoverDate: true, status: true, submittedAmount: true, verifiedAmount: true, rejectionCount: true, lastRejectionNote: true },
      }),
    ]);
    const agentIds = [...new Set([...cash.map((row) => row.agentId!), ...handovers.map((row) => row.agentId)])];
    const agents = await this.prisma.agent.findMany({
      where: { id: { in: agentIds } },
      select: { id: true, isActive: true, user: { select: { fullName: true } }, manager: { select: { user: { select: { fullName: true } }, branch: { select: { name: true } } } } },
    });
    const today = todayKey();
    const round = (value: number) => Math.round(value * 100) / 100;

    const rows = agents.map((agent) => {
      const days = new Map<string, { collected: number }>();
      cash.filter((row) => row.agentId === agent.id).forEach((row) => {
        const key = businessDateKey(row.entryDate);
        const current = days.get(key) || { collected: 0 };
        current.collected += Number(row._sum.amount || 0) + Number(row._sum.latePaymentCharge || 0);
        days.set(key, current);
      });
      const agentHandovers = handovers.filter((row) => row.agentId === agent.id);
      let collected = 0;
      let verified = 0;
      let unmatched = 0;
      let excess = 0;
      const openDays: Array<{ date: string; collected: number; status: string; note?: string | null }> = [];
      for (const [date, day] of days) {
        const handover = agentHandovers.find((row) => businessDateKey(row.handoverDate) === date);
        const verifiedCash = handover?.status === 'VERIFIED' ? Number(handover.verifiedAmount || 0) : 0;
        collected += day.collected;
        verified += verifiedCash;
        const gap = round(day.collected - verifiedCash);
        if (Math.abs(gap) > 0.005) {
          // gap > 0: cash not yet verified (or short); gap < 0: more cash verified than the
          // books show (e.g. an entry corrected down after the handover was verified).
          unmatched += Math.max(0, gap);
          excess += Math.max(0, -gap);
          openDays.push({
            date,
            collected: round(day.collected),
            status: !handover ? (date === today ? 'DUE_TODAY' : 'NOT_SUBMITTED') : handover.status === 'VERIFIED' ? (gap > 0 ? 'VERIFIED_SHORT' : 'VERIFIED_EXCESS') : handover.status,
            note: handover?.lastRejectionNote,
          });
        }
      }
      return {
        agentId: agent.id,
        agentName: agent.user.fullName,
        active: agent.isActive,
        managerName: agent.manager?.user.fullName,
        branchName: agent.manager?.branch?.name,
        collected: round(collected),
        verified: round(verified),
        unmatched: round(unmatched),
        excess: round(excess),
        rejections: agentHandovers.reduce((sum, row) => sum + row.rejectionCount, 0),
        openDays: openDays.sort((a, b) => b.date.localeCompare(a.date)),
      };
    }).sort((a, b) => b.unmatched + b.excess - (a.unmatched + a.excess) || b.rejections - a.rejections);

    return {
      startDate: startKey,
      endDate: endKey,
      totals: {
        collected: round(rows.reduce((sum, row) => sum + row.collected, 0)),
        verified: round(rows.reduce((sum, row) => sum + row.verified, 0)),
        unmatched: round(rows.reduce((sum, row) => sum + row.unmatched, 0)),
        excess: round(rows.reduce((sum, row) => sum + row.excess, 0)),
        rejections: rows.reduce((sum, row) => sum + row.rejections, 0),
        agentsWithIssues: rows.filter((row) => row.openDays.some((day) => day.status !== 'DUE_TODAY') || row.rejections > 0).length,
      },
      agents: rows,
    };
  }
}
