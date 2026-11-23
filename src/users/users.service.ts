import { Injectable, NotFoundException } from '@nestjs/common';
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
        agent: { include: { market: true, manager: { include: { user: true, branch: true } } } },
      },
    });
  }

  async findById(id: number) {
    return this.prisma.user.findUnique({
      where: { id },
      include: {
        role: true,
        manager: { include: { branch: true } },
        agent: { include: { market: true, manager: { include: { user: true, branch: true } } } },
      },
    });
  }

  async create(createUserDto: CreateUserDto) {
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

  async update(id: number, updateUserDto: UpdateUserDto) {
    const user = await this.findById(id);
    if (!user) throw new NotFoundException('User not found');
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

  async resetPassword(id: number, passwordText: string, actorId?: number) {
    const user = await this.findById(id);
    if (!user) throw new NotFoundException('User not found');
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

  async delete(id: number) {
    const user = await this.findById(id);
    if (!user) throw new NotFoundException('User not found');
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

  async forceLogout(id: number) {
    await this.prisma.user.update({ where: { id }, data: { refreshToken: null } });
    try {
      await this.prisma.userSession.updateMany({ where: { userId: id, revoked: false }, data: { revoked: true, revokedAt: new Date() } });
    } catch (error) {
      // Older demo databases may not have UserSession yet; refresh token reset above still logs the user out.
    }
    return { success: true };
  }
}
