import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import { PrismaService } from '../shared/prisma.service';
import { CreateUserDto } from './dto/create-user.dto';
import { UpdateUserDto } from './dto/update-user.dto';

@Injectable()
export class UsersService {
  constructor(private readonly prisma: PrismaService) {}

  async findByEmail(email: string) {
    return this.prisma.user.findUnique({
      where: { email },
      include: {
        role: true,
        manager: { include: { branch: true } },
        agent: { include: { market: true, markets: { include: { market: true }, orderBy: { marketId: 'asc' } }, manager: { include: { user: true, branch: true } } } },
      },
    });
  }

  async findById(id: number) {
    return this.prisma.user.findUnique({
      where: { id },
      include: {
        role: true,
        manager: { include: { branch: true } },
        agent: { include: { market: true, markets: { include: { market: true }, orderBy: { marketId: 'asc' } }, manager: { include: { user: true, branch: true } } } },
      },
    });
  }

  /** Roles only the company owner may create, edit or control. */
  private static readonly PROTECTED_ROLES = ['SUPER_ADMIN', 'ADMIN'];

  private actorRole(actor?: any) {
    return String(actor?.role?.name || actor?.role || '');
  }

  private async roleName(roleId?: number) {
    if (!roleId) return undefined;
    const role = await this.prisma.role.findUnique({ where: { id: roleId } });
    if (!role) throw new NotFoundException('Role not found');
    return role.name;
  }

  /** Admins may manage managers/agents only; owner and admin accounts are owner-controlled. */
  private assertCanManage(actor: any, targetRole?: string, actingOnSelf = false) {
    if (!actor || this.actorRole(actor) === 'SUPER_ADMIN') return;
    if (targetRole && UsersService.PROTECTED_ROLES.includes(targetRole) && !actingOnSelf) {
      throw new ForbiddenException('Only the company owner can manage owner and admin accounts.');
    }
  }

  async create(createUserDto: CreateUserDto, actor?: any) {
    this.assertCanManage(actor, await this.roleName(createUserDto.roleId));
    const password = await bcrypt.hash(createUserDto.password, 12);
    return this.prisma.user.create({
      data: {
        email: createUserDto.email,
        password,
        fullName: createUserDto.fullName,
        phone: createUserDto.phone,
        role: { connect: { id: createUserDto.roleId } },
      },
      include: { role: true },
    });
  }

  async update(id: number, updateUserDto: UpdateUserDto, actor?: any) {
    const user = await this.findById(id);
    if (!user) throw new NotFoundException('User not found');
    this.assertCanManage(actor, user.role?.name, actor?.id === id && !updateUserDto.roleId && updateUserDto.isActive === undefined);
    if (updateUserDto.roleId) this.assertCanManage(actor, await this.roleName(updateUserDto.roleId));
    const data: any = { fullName: updateUserDto.fullName, phone: updateUserDto.phone, isActive: updateUserDto.isActive };
    if (updateUserDto.password) {
      data.password = await bcrypt.hash(updateUserDto.password, 12);
    }
    if (updateUserDto.roleId) {
      data.role = { connect: { id: updateUserDto.roleId } };
    }
    const updated = await this.prisma.user.update({ where: { id }, data, include: { role: true } });
    await this.prisma.auditLog.create({
      data: {
        userId: id,
        action: 'USER_UPDATED',
        resource: 'User',
        detail: `Updated ${updated.email}`,
      },
    });
    return updated;
  }

  async resetPassword(id: number, passwordText: string, actorId?: number, actor?: any) {
    const user = await this.findById(id);
    if (!user) throw new NotFoundException('User not found');
    this.assertCanManage(actor, user.role?.name);
    const password = await bcrypt.hash(passwordText, 12);
    const updated = await this.prisma.user.update({
      where: { id },
      data: { password, refreshToken: null },
      include: { role: true },
    });
    await this.prisma.auditLog.create({
      data: {
        userId: actorId,
        action: 'PASSWORD_RESET',
        resource: 'User',
        detail: `Password reset for ${updated.email}`,
      },
    });
    return updated;
  }

  async list() {
    return this.prisma.user.findMany({ include: { role: true } });
  }

  async delete(id: number, actor?: any) {
    const user = await this.findById(id);
    if (!user) throw new NotFoundException('User not found');
    this.assertCanManage(actor, user.role?.name);
    return this.prisma.user.update({ where: { id }, data: { isActive: false, refreshToken: null }, include: { role: true } });
  }

  async sessions() {
    try {
      return await this.prisma.userSession.findMany({
        where: { revoked: false },
        orderBy: { createdAt: 'desc' },
        include: { user: { include: { role: true } } },
      });
    } catch (error) {
      return [];
    }
  }

  async forceLogout(id: number, actor?: any) {
    const user = await this.findById(id);
    if (!user) throw new NotFoundException('User not found');
    this.assertCanManage(actor, user.role?.name);
    await this.prisma.user.update({ where: { id }, data: { refreshToken: null } });
    try {
      await this.prisma.userSession.updateMany({ where: { userId: id, revoked: false }, data: { revoked: true, revokedAt: new Date() } });
    } catch (error) {
      // Older demo databases may not have UserSession yet; refresh token reset above still logs the user out.
    }
    return { success: true };
  }
}
