import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../shared/prisma.service';

@Injectable()
export class RolesPermissionsService {
  constructor(private readonly prisma: PrismaService) {}

  listRoles() {
    return this.prisma.role.findMany({ include: { permissions: { include: { permission: true } }, users: true } });
  }

  listPermissions() {
    return this.prisma.permission.findMany();
  }

  async updateRolePermissions(roleId: number, permissionNames: string[]) {
    const role = await this.prisma.role.findUnique({ where: { id: roleId } });
    if (!role) throw new NotFoundException('Role not found.');

    const uniqueNames = Array.from(new Set(permissionNames.map((name) => name.trim()).filter(Boolean)));
    for (const name of uniqueNames) {
      await this.prisma.permission.upsert({
        where: { name },
        update: {},
        create: { name, description: name.split('.').join(' ') },
      });
    }

    const permissions = await this.prisma.permission.findMany({ where: { name: { in: uniqueNames } } });
    await this.prisma.$transaction([
      this.prisma.rolePermission.deleteMany({ where: { roleId } }),
      ...permissions.map((permission) => this.prisma.rolePermission.create({ data: { roleId, permissionId: permission.id } })),
    ]);

    await this.prisma.auditLog.create({
      data: {
        action: 'ROLE_PERMISSIONS_UPDATED',
        resource: 'Role',
        detail: `${role.name}: ${uniqueNames.join(', ') || 'no permissions'}`,
      },
    });

    return this.prisma.role.findUnique({ where: { id: roleId }, include: { permissions: { include: { permission: true } }, users: true } });
  }
}
