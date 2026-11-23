import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../shared/prisma.service';
import { CreateLoanAccountDto } from './dto/create-loan-account.dto';
import { CreateShopOwnerDto } from './dto/create-shop-owner.dto';
import { UpdateShopOwnerDto } from './dto/update-shop-owner.dto';
import { agentMarketIds } from '../common/agent-markets';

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

  create(dto: CreateShopOwnerDto) {
    return this.prisma.shopOwner.create({ data: this.customerData(dto) as any, include: { market: true, manager: { include: { user: true } } } });
  }

  list(filters: { marketId?: number; marketIds?: number[]; managerId?: number }) {
    return this.prisma.shopOwner.findMany({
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

  findOne(id: number) {
    return this.prisma.shopOwner.findUnique({
      where: { id },
      include: {
        market: { include: { branch: true } },
        manager: { include: { user: true } },
        loanAccounts: { include: { transactions: { orderBy: { entryDate: 'asc' }, include: { agent: { include: { user: true } }, manager: { include: { user: true } } } } } },
        moneyTransactions: { orderBy: { entryDate: 'desc' }, include: { agent: { include: { user: true } }, manager: { include: { user: true } } } },
      },
    });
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

  update(id: number, dto: UpdateShopOwnerDto) {
    return this.prisma.shopOwner.update({
      where: { id },
      data: this.customerData(dto) as any,
      include: {
        market: { include: { branch: true } },
        manager: { include: { user: true } },
        loanAccounts: { include: { transactions: { orderBy: { entryDate: 'asc' }, include: { agent: { include: { user: true } }, manager: { include: { user: true } } } } } },
        moneyTransactions: { orderBy: { entryDate: 'desc' }, include: { agent: { include: { user: true } }, manager: { include: { user: true } } } },
      },
    });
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
