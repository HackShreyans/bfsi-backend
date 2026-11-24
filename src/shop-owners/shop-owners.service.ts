import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../shared/prisma.service';
import { CreateLoanAccountDto } from './dto/create-loan-account.dto';
import { CreateShopOwnerDto } from './dto/create-shop-owner.dto';
import { UpdateShopOwnerDto } from './dto/update-shop-owner.dto';
import { agentMarketIds } from '../common/agent-markets';
import { loadCustomerScores, loadLoanStats } from '../common/loan-stats';
import { normalizeKyc } from '../common/kyc';

@Injectable()
export class ShopOwnersService {
  constructor(private readonly prisma: PrismaService) {}

  private customerData(dto: CreateShopOwnerDto | UpdateShopOwnerDto) {
    return {
      ...dto,
      ...(dto.kycVerifiedAt ? { kycVerifiedAt: new Date(dto.kycVerifiedAt) } : {}),
      ...(dto.kycReviewDate ? { kycReviewDate: new Date(dto.kycReviewDate) } : {}),
      ...(dto.consentAt ? { consentAt: new Date(dto.consentAt) } : {}),
    };
  }

  /** One customer per Aadhaar / PAN: refuse duplicates with a clear message. */
  private async ensureUniqueKyc(dto: { aadhaarNo?: string | null; panNo?: string | null }, exceptId?: number) {
    for (const [field, label] of [['aadhaarNo', 'Aadhaar'], ['panNo', 'PAN']] as const) {
      const value = dto[field];
      if (!value) continue;
      const existing = await this.prisma.shopOwner.findFirst({
        where: { [field]: value, ...(exceptId ? { id: { not: exceptId } } : {}) },
        select: { customerCode: true, fullName: true, market: { select: { name: true } } },
      });
      if (existing) {
        throw new ConflictException(`This ${label} is already registered to customer ${existing.customerCode} (${existing.fullName}, ${existing.market?.name || 'market'}). One person can have only one customer record.`);
      }
    }
  }

  /** Database unique index is the final guard against two simultaneous registrations. */
  private duplicateKycError(error: unknown): never {
    if ((error as any)?.code === 'P2002') {
      const target = String((error as any)?.meta?.target || '');
      if (target.includes('aadhaar')) throw new ConflictException('This Aadhaar is already registered to another customer.');
      if (target.includes('pan')) throw new ConflictException('This PAN is already registered to another customer.');
    }
    throw error;
  }

  async create(input: CreateShopOwnerDto) {
    const dto = normalizeKyc(input);
    await this.ensureUniqueKyc(dto);
    return this.prisma.shopOwner
      .create({ data: this.customerData(dto) as any, include: { market: true, manager: { include: { user: true } } } })
      .catch((error) => this.duplicateKycError(error));
  }

  /** Adds repayment stats to each loan and a repayment score to each customer. */
  private async withStats<T extends { id: number; loanAccounts?: any[] }>(owners: T[]) {
    const loans = owners.flatMap((owner) => owner.loanAccounts || []);
    const [loanStats, scores] = await Promise.all([
      loadLoanStats(this.prisma, loans),
      loadCustomerScores(this.prisma, owners.map((owner) => owner.id)),
    ]);
    return owners.map((owner) => ({
      ...owner,
      repayment: scores.get(owner.id),
      loanAccounts: (owner.loanAccounts || []).map((loan) => ({ ...loan, stats: loanStats.get(loan.id) })),
    }));
  }

  async list(filters: { marketId?: number; marketIds?: number[]; managerId?: number }) {
    const owners = await this.prisma.shopOwner.findMany({
      where: {
        ...(filters.marketId ? { marketId: filters.marketId } : filters.marketIds ? { marketId: { in: filters.marketIds } } : {}),
        ...(filters.managerId ? { managerId: filters.managerId } : {}),
      },
      orderBy: [{ routeOrder: 'asc' }, { createdAt: 'desc' }],
      include: {
        market: { include: { branch: true } },
        manager: { include: { user: true } },
        loanAccounts: { orderBy: { createdAt: 'desc' }, take: 1 },
      },
    });
    return this.withStats(owners);
  }

  async listForUser(user: any, filters: { marketId?: number; managerId?: number }) {
    if (user?.role === 'AGENT') {
      const agent = await this.prisma.agent.findUnique({ where: { userId: user.id }, select: { id: true, marketId: true, managerId: true } });
      if (!agent) return [];
      const marketIds = await agentMarketIds(this.prisma, agent);
      if (!marketIds.length) return [];
      // An agent may narrow to one of their markets, never widen beyond them.
      if (filters.marketId) return marketIds.includes(Number(filters.marketId)) ? this.list({ marketId: Number(filters.marketId), managerId: agent.managerId }) : [];
      return this.list({ marketIds, managerId: agent.managerId });
    }
    if (user?.role === 'MANAGER') {
      const manager = await this.prisma.manager.findUnique({ where: { userId: user.id }, select: { id: true, branchId: true } });
      if (!manager) throw new NotFoundException('Manager profile not found.');
      if (filters.marketId) {
        const market = await this.prisma.market.findFirst({ where: { id: filters.marketId, branchId: manager.branchId } });
        if (!market) throw new NotFoundException('Market not found in this manager branch.');
      }
      return this.list({ marketId: filters.marketId, managerId: manager.id });
    }
    return this.list(filters);
  }

  async findOne(id: number) {
    const owner = await this.prisma.shopOwner.findUnique({
      where: { id },
      include: {
        market: { include: { branch: true } },
        manager: { include: { user: true } },
        loanAccounts: { include: { transactions: { orderBy: { entryDate: 'asc' }, include: { agent: { include: { user: true } }, manager: { include: { user: true } } } } } },
        moneyTransactions: { orderBy: { entryDate: 'desc' }, include: { agent: { include: { user: true } }, manager: { include: { user: true } } } },
      },
    });
    if (!owner) return owner;
    const [withStats] = await this.withStats([owner]);
    // Agents who collect in this customer's market (primary or additional assignment).
    const agents = await this.prisma.agent.findMany({
      where: { isActive: true, OR: [{ marketId: owner.marketId }, { markets: { some: { marketId: owner.marketId } } }] },
      select: { id: true, user: { select: { fullName: true, phone: true } } },
    });
    return { ...withStats, collectionAgents: agents.map((agent) => ({ id: agent.id, name: agent.user.fullName, phone: agent.user.phone })) };
  }

  async findOneForUser(id: number, user: any) {
    if (!['MANAGER', 'AGENT'].includes(user?.role)) return this.findOne(id);
    const allowed = user.role === 'AGENT'
      ? await this.prisma.agent.findUnique({ where: { userId: user.id }, select: { id: true, marketId: true, managerId: true } })
      : await this.prisma.manager.findUnique({ where: { userId: user.id }, select: { id: true } });
    const agentMarkets = user.role === 'AGENT' && allowed ? await agentMarketIds(this.prisma, allowed as any) : [];
    const owner = await this.prisma.shopOwner.findFirst({
      where: user.role === 'AGENT'
        ? { id, marketId: { in: agentMarkets.length ? agentMarkets : [-1] }, managerId: (allowed as any)?.managerId || -1 }
        : { id, managerId: (allowed as any)?.id || -1 },
    });
    if (!owner) throw new NotFoundException('Customer not found in your assigned scope.');
    return this.findOne(id);
  }

  async createForUser(dto: CreateShopOwnerDto, user: any) {
    if (user?.role !== 'MANAGER') return this.create(dto);
    const manager = await this.prisma.manager.findUnique({ where: { userId: user.id }, select: { id: true, branchId: true } });
    if (!manager) throw new NotFoundException('Manager profile not found.');
    const market = await this.prisma.market.findFirst({ where: { id: dto.marketId, branchId: manager.branchId, isActive: true } });
    if (!market) throw new BadRequestException('Market is outside this manager branch.');
    return this.create({ ...dto, managerId: manager.id });
  }

  async update(id: number, input: UpdateShopOwnerDto) {
    const dto = normalizeKyc(input as any) as UpdateShopOwnerDto;
    await this.ensureUniqueKyc(dto as any, id);
    return this.prisma.shopOwner.update({
      where: { id },
      data: this.customerData(dto) as any,
      include: {
        market: { include: { branch: true } },
        manager: { include: { user: true } },
        loanAccounts: { include: { transactions: { orderBy: { entryDate: 'asc' }, include: { agent: { include: { user: true } }, manager: { include: { user: true } } } } } },
        moneyTransactions: { orderBy: { entryDate: 'desc' }, include: { agent: { include: { user: true } }, manager: { include: { user: true } } } },
      },
    }).catch((error) => this.duplicateKycError(error));
  }

  async updateForUser(id: number, dto: UpdateShopOwnerDto, user: any) {
    if (user?.role !== 'MANAGER') return this.update(id, dto);
    await this.findOneForUser(id, user);
    const manager = await this.prisma.manager.findUnique({ where: { userId: user.id }, select: { id: true, branchId: true } });
    if (dto.marketId) {
      const market = await this.prisma.market.findFirst({ where: { id: dto.marketId, branchId: manager!.branchId } });
      if (!market) throw new BadRequestException('Market is outside this manager branch.');
    }
    return this.update(id, { ...dto, managerId: manager!.id });
  }

  createLoan(dto: CreateLoanAccountDto) {
    return this.prisma.loanAccount.create({
      data: {
        ...dto,
        startDate: new Date(dto.startDate),
      },
      include: { shopOwner: true },
    });
  }

  async createLoanForUser(dto: CreateLoanAccountDto, user: any) {
    if (user?.role === 'MANAGER') await this.findOneForUser(dto.shopOwnerId, user);
    return this.createLoan(dto);
  }
}
