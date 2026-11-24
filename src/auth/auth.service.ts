import { BadRequestException, Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcrypt';
import { UsersService } from '../users/users.service';
import { PrismaService } from '../shared/prisma.service';

@Injectable()
export class AuthService {
  constructor(
    private readonly usersService: UsersService,
    private readonly jwtService: JwtService,
    private readonly prisma: PrismaService,
  ) {}

  async validateUser(email: string, password: string) {
    const user = await this.usersService.findByEmail(email);
    if (!user || !user.isActive || !(await bcrypt.compare(password, user.password))) {
      throw new UnauthorizedException('Invalid credentials');
    }
    return user;
  }

  async login(user: any, options: { recordSession?: boolean } = {}) {
    const payload = { sub: user.id, email: user.email, role: user.role.name };
    const accessToken = this.jwtService.sign(payload);
    const refreshToken = await this.generateRefreshToken(user.id);
    // A silent token refresh is the same session, so it is not recorded again.
    if (options.recordSession !== false) try {
      await this.prisma.userSession.create({
        data: {
          userId: user.id,
          role: user.role.name,
          tokenHint: refreshToken.slice(-10),
        },
      });
    } catch {
      // Session tracking is optional until the latest migration is applied.
    }

    return {
      accessToken,
      refreshToken,
      user: {
        id: user.id,
        email: user.email,
        fullName: user.fullName,
        role: user.role.name,
        manager: user.manager
          ? {
              id: user.manager.id,
              branchId: user.manager.branchId,
              branchName: user.manager.branch?.name,
            }
          : undefined,
        agent: user.agent
          ? {
              id: user.agent.id,
              managerId: user.agent.managerId,
              managerName: user.agent.manager?.user?.fullName,
              branchId: user.agent.manager?.branchId,
              branchName: user.agent.manager?.branch?.name,
              marketId: user.agent.marketId,
              marketName: user.agent.market?.name,
              // All assigned markets (primary first), for market-wise customer lists.
              markets: (() => {
                const list: Array<{ id: number; name: string }> = (user.agent.markets || []).map((item: { market: { id: number; name: string } }) => ({ id: item.market.id, name: item.market.name }));
                if (user.agent.market && !list.some((item: { id: number }) => item.id === user.agent!.market!.id)) list.unshift({ id: user.agent.market.id, name: user.agent.market.name });
                return list.sort((a: { id: number; name: string }, b: { id: number; name: string }) => (a.id === user.agent!.marketId ? -1 : b.id === user.agent!.marketId ? 1 : a.name.localeCompare(b.name)));
              })(),
            }
          : undefined,
      },
    };
  }

  async generateRefreshToken(userId: number) {
    const token = this.jwtService.sign({ sub: userId }, { expiresIn: process.env.JWT_REFRESH_EXPIRES_IN || '7d', secret: process.env.JWT_REFRESH_SECRET });
    await this.prisma.user.update({ where: { id: userId }, data: { refreshToken: token } });
    return token;
  }

  async refreshToken(refreshToken: string) {
    try {
      const payload = this.jwtService.verify(refreshToken, { secret: process.env.JWT_REFRESH_SECRET });
      const user = await this.usersService.findById(payload.sub);
      // Deactivated users can never renew; force-logout clears the stored token.
      if (!user || !user.isActive || user.refreshToken !== refreshToken) {
        throw new UnauthorizedException('Invalid refresh token');
      }
      return this.login(user, { recordSession: false });
    } catch (error) {
      throw new UnauthorizedException('Refresh token invalid or expired');
    }
  }

  async changePassword(userId: number, currentPassword: string, newPassword: string) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user || !(await bcrypt.compare(currentPassword, user.password))) {
      throw new BadRequestException('Current password is incorrect.');
    }

    const password = await bcrypt.hash(newPassword, 12);
    await this.prisma.user.update({
      where: { id: userId },
      data: { password, refreshToken: null },
    });
    await this.prisma.auditLog.create({
      data: { userId, action: 'PASSWORD_CHANGED', resource: 'User', detail: 'User changed own password.' },
    });
    return { success: true };
  }
}
