import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../shared/prisma.service';
import { CreateMarketDto } from './dto/create-market.dto';
import { UpdateMarketDto } from './dto/update-market.dto';

@Injectable()
export class MarketsService {
  constructor(private readonly prisma: PrismaService) {}

  create(dto: CreateMarketDto) {
    return this.prisma.market.upsert({
      where: { branchId_name: { branchId: dto.branchId, name: dto.name } },
      update: {},
      create: dto,
      include: { branch: true },
    });
  }

  list(branchId?: number) {
    return this.prisma.market.findMany({
      where: branchId ? { branchId } : undefined,
      orderBy: { name: 'asc' },
      include: {
        branch: true,
        _count: { select: { shopOwners: true, moneyTransactions: true } },
      },
    });
  }

  async listForUser(user: any, branchId?: number) {
    if (user?.role !== 'MANAGER') return this.list(branchId);
    const manager = await this.prisma.manager.findUnique({ where: { userId: user.id }, select: { branchId: true } });
    if (!manager) throw new NotFoundException('Manager profile not found.');
    return this.list(manager.branchId);
  }

  findOne(id: number) {
    return this.prisma.market.findUnique({
      where: { id },
      include: {
        branch: true,
        shopOwners: true,
        moneyTransactions: { orderBy: { entryDate: 'desc' }, take: 20 },
      },
    });
  }

  async findOneForUser(id: number, user: any) {
    if (user?.role !== 'MANAGER') return this.findOne(id);
    const manager = await this.prisma.manager.findUnique({ where: { userId: user.id }, select: { branchId: true } });
    if (!manager) throw new NotFoundException('Manager profile not found.');
    const market = await this.prisma.market.findFirst({ where: { id, branchId: manager.branchId } });
    if (!market) throw new NotFoundException('Market not found in this manager branch.');
    return this.findOne(id);
  }

  update(id: number, dto: UpdateMarketDto) {
    return this.prisma.market.update({ where: { id }, data: dto, include: { branch: true } });
  }

  remove(id: number) {
    return this.prisma.market.delete({ where: { id } });
  }
}
