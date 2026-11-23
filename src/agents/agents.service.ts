import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import { PrismaService } from '../shared/prisma.service';
import { CreateAgentDto } from './dto/create-agent.dto';
import { UpdateAgentDto } from './dto/update-agent.dto';

@Injectable()
export class AgentsService {
  constructor(private readonly prisma: PrismaService) {}

  private async ensureMarketBelongsToManagerBranch(managerId: number, marketId?: number | null) {
    if (!marketId) return;
    const manager = await this.prisma.manager.findUnique({ where: { id: managerId }, select: { branchId: true } });
    if (!manager) throw new NotFoundException('Manager not found.');

    const market = await this.prisma.market.findFirst({ where: { id: marketId, branchId: manager.branchId, isActive: true } });
    if (!market) throw new BadRequestException('Selected market does not belong to this manager branch.');
  }

  list(managerId?: number) {
    return this.prisma.agent.findMany({
      where: {
        ...(managerId ? { managerId } : {}),
      },
      orderBy: { createdAt: 'desc' },
      include: { user: true, market: true, manager: { include: { user: true, branch: true } } },
    });
  }

  async listForUser(user: any, managerId?: number) {
    if (user?.role !== 'MANAGER') return this.list(managerId);
    const manager = await this.prisma.manager.findUnique({ where: { userId: user.id }, select: { id: true } });
    if (!manager) throw new NotFoundException('Manager profile not found.');
    return this.list(manager.id);
  }

  async createForUser(dto: CreateAgentDto, user: any) {
    const manager = await this.prisma.manager.findUnique({ where: { userId: user.id }, select: { id: true } });
    if (!manager) throw new NotFoundException('Manager profile not found.');
    return this.create({ ...dto, managerId: manager.id });
  }

  async create(dto: CreateAgentDto) {
    await this.ensureMarketBelongsToManagerBranch(dto.managerId, dto.marketId);
    const password = await bcrypt.hash(dto.password, 12);
    const existingUser = await this.prisma.user.findUnique({ where: { email: dto.email }, include: { role: true, agent: true } });
    if (existingUser && existingUser.role.name !== 'AGENT') {
      throw new BadRequestException('Email already has a login.');
    }
    // Never take over an existing agent through "create" (it would move them to
    // another manager, change their password and re-activate a deactivated agent).
    if (existingUser?.agent) {
      throw new BadRequestException('An agent with this email already exists. Edit that agent instead.');
    }

    return this.prisma.$transaction(async (tx) => {
      const agentRole = await tx.role.upsert({
        where: { name: 'AGENT' },
        update: {},
        create: { name: 'AGENT', description: 'Collection agent' },
      });

      const user = existingUser
        ? await tx.user.update({
            where: { id: existingUser.id },
            data: {
              fullName: dto.fullName,
              phone: dto.phone,
              password,
              roleId: agentRole.id,
              isActive: true,
              refreshToken: null,
            },
          })
        : await tx.user.create({
            data: {
              fullName: dto.fullName,
              email: dto.email,
              phone: dto.phone,
              password,
              roleId: agentRole.id,
            },
          });

      if (existingUser?.agent) {
        return tx.agent.update({
          where: { id: existingUser.agent.id },
          data: {
            managerId: dto.managerId,
            marketId: dto.marketId,
            isActive: true,
          },
          include: { user: true, market: true, manager: { include: { user: true, branch: true } } },
        });
      }

      return tx.agent.create({
        data: {
          userId: user.id,
          managerId: dto.managerId,
          marketId: dto.marketId,
        },
        include: { user: true, market: true, manager: { include: { user: true, branch: true } } },
      });
    });
  }

  async update(id: number, dto: UpdateAgentDto, actorId?: number) {
    const agent = await this.prisma.agent.findUnique({ where: { id }, include: { user: true } });
    if (!agent) throw new NotFoundException('Agent not found.');
    await this.ensureMarketBelongsToManagerBranch(agent.managerId, dto.marketId);

    if (dto.email && dto.email !== agent.user.email) {
      const duplicate = await this.prisma.user.findUnique({ where: { email: dto.email }, select: { id: true } });
      if (duplicate) throw new BadRequestException('This email is already used by another login.');
    }

    const password = dto.password ? await bcrypt.hash(dto.password, 12) : undefined;

    return this.prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: agent.userId },
        data: {
          ...(dto.fullName !== undefined ? { fullName: dto.fullName } : {}),
          ...(dto.email !== undefined ? { email: dto.email } : {}),
          ...(dto.phone !== undefined ? { phone: dto.phone || null } : {}),
          ...(password ? { password, refreshToken: null } : {}),
          ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
        },
      });
      const updated = await tx.agent.update({
        where: { id },
        data: {
          ...(dto.marketId !== undefined ? { marketId: dto.marketId } : {}),
          ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
        },
        include: { user: true, market: true, manager: { include: { user: true, branch: true } } },
      });
      await tx.auditLog.create({
        data: {
          userId: actorId,
          action: 'AGENT_UPDATED',
          resource: 'Agent',
          detail: `Updated credentials or market assignment for ${updated.user.email}`,
        },
      });
      return updated;
    });
  }

  async updateForUser(id: number, dto: UpdateAgentDto, user: any) {
    const manager = await this.prisma.manager.findUnique({ where: { userId: user.id }, select: { id: true } });
    if (!manager) throw new NotFoundException('Manager profile not found.');
    const owned = await this.prisma.agent.findFirst({ where: { id, managerId: manager.id } });
    if (!owned) throw new NotFoundException('Agent not found under this manager.');
    return this.update(id, dto, user.id);
  }
}
