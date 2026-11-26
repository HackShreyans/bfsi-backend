import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import { RoleName } from '@prisma/client';
import { PrismaService } from '../shared/prisma.service';
import { CreateManagerDto } from './dto/create-manager.dto';
import { UpdateManagerDto } from './dto/update-manager.dto';
import { businessDateKey } from '../common/business-date';

@Injectable()
export class ManagersService {
  constructor(private readonly prisma: PrismaService) {}

  async create(dto: CreateManagerDto) {
    const [branch, existingUser, managerRole] = await Promise.all([
      this.prisma.branch.findUnique({ where: { id: dto.branchId } }),
      this.prisma.user.findUnique({ where: { email: dto.email }, include: { role: true, manager: true } }),
      this.prisma.role.findUnique({ where: { name: RoleName.MANAGER } }),
    ]);

    if (!branch) throw new NotFoundException('Branch not found');
    if (existingUser && existingUser.role.name !== RoleName.MANAGER) {
      throw new ConflictException('Email already has a login');
    }
    // Never overwrite an existing manager through "create": it would reset their
    // password, branch and opening cash (the base of every historical cash figure).
    if (existingUser?.manager) {
      throw new ConflictException('A manager with this email already exists. Edit that manager instead.');
    }
    if (!managerRole) throw new NotFoundException('Manager role not found');

    const password = await bcrypt.hash(dto.password, 12);

    return this.prisma.$transaction(async (tx) => {
      const user = existingUser
        ? await tx.user.update({
            where: { id: existingUser.id },
            data: {
              fullName: dto.fullName,
              phone: dto.phone,
              password,
              roleId: managerRole.id,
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
              roleId: managerRole.id,
            },
          });

      if (existingUser?.manager) {
        return tx.manager.update({
          where: { id: existingUser.manager.id },
          data: {
            branchId: dto.branchId,
            openingCash: dto.openingCash || 0,
          },
          include: { user: { include: { role: true } }, branch: true },
        });
      }

      return tx.manager.create({
        data: {
          userId: user.id,
          branchId: dto.branchId,
          openingCash: dto.openingCash || 0,
        },
        include: { user: { include: { role: true } }, branch: true },
      });
    });
  }

  list() {
    return this.prisma.manager.findMany({
      include: { user: { include: { role: true } }, branch: true },
      orderBy: { createdAt: 'desc' },
    });
  }

  findOne(id: number) {
    return this.prisma.manager.findUnique({
      where: { id },
      include: {
        user: { include: { role: true } },
        branch: true,
        shopOwners: { include: { market: true, loanAccounts: true } },
      },
    });
  }

  async update(id: number, dto: UpdateManagerDto, actorId?: number) {
    const current = await this.prisma.manager.findUnique({ where: { id }, include: { user: true } });
    if (!current) throw new NotFoundException('Manager not found');
    if (dto.openingCash !== undefined) {
      // Opening cash is the cash in hand when the manager starts using the app. Every day
      // close stores figures built on it, so it cannot change after the first close.
      const firstClose = await this.prisma.dayClose.findFirst({ where: { managerId: id }, orderBy: { closeDate: 'asc' }, select: { closeDate: true } });
      if (firstClose) {
        throw new BadRequestException(`Opening cash is locked: the first day close (${businessDateKey(firstClose.closeDate)}) already uses it. Record a bank / cash movement instead.`);
      }
    }
    const updated = await this.prisma.manager.update({
      where: { id },
      data: {
        ...(dto.branchId ? { branch: { connect: { id: dto.branchId } } } : {}),
        ...(dto.openingCash !== undefined ? { openingCash: Number(dto.openingCash).toFixed(2) } : {}),
      },
      include: { user: { include: { role: true } }, branch: true },
    });
    if (dto.openingCash !== undefined) {
      await this.prisma.auditLog.create({
        data: {
          userId: actorId,
          action: 'MANAGER_OPENING_CASH_SET',
          resource: 'Manager',
          detail: `Opening cash of ${current.user.fullName} set from ${Number(current.openingCash || 0).toFixed(2)} to ${Number(dto.openingCash).toFixed(2)}${dto.openingCashNote ? ` (${dto.openingCashNote})` : ''}`,
        },
      });
    }
    return updated;
  }

  async remove(id: number) {
    const manager = await this.prisma.manager.findUnique({ where: { id } });
    if (!manager) throw new NotFoundException('Manager not found');
    const user = await this.prisma.user.update({
      where: { id: manager.userId },
      data: { isActive: false, refreshToken: null },
    });
    await this.prisma.auditLog.create({
      data: {
        userId: manager.userId,
        action: 'MANAGER_DEACTIVATED',
        resource: 'Manager',
        detail: `Deactivated manager login ${user.email}`,
      },
    });
    return { id, deactivated: true };
  }
}
