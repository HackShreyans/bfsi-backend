import { Injectable } from '@nestjs/common';
import { PrismaService } from '../shared/prisma.service';
import { CreateBranchDto } from './dto/create-branch.dto';
import { UpdateBranchDto } from './dto/update-branch.dto';

@Injectable()
export class BranchesService {
  constructor(private readonly prisma: PrismaService) {}

  create(dto: CreateBranchDto) {
    return this.prisma.branch.create({ data: dto });
  }

  list() {
    return this.prisma.branch.findMany({
      orderBy: { name: 'asc' },
      include: {
        markets: true,
        managers: { include: { user: true } },
        admin: { select: { id: true, fullName: true, email: true } },
      },
    });
  }

  findOne(id: number) {
    return this.prisma.branch.findUnique({
      where: { id },
      include: {
        markets: { include: { _count: { select: { shopOwners: true, moneyTransactions: true } } } },
        managers: { include: { user: true } },
        admin: { select: { id: true, fullName: true, email: true } },
      },
    });
  }

  async update(id: number, dto: UpdateBranchDto, actorId?: number) {
    const updated = await this.prisma.branch.update({
      where: { id },
      data: dto,
      include: { admin: { select: { id: true, fullName: true, email: true } } },
    });
    await this.prisma.auditLog.create({
      data: {
        userId: actorId,
        action: dto.adminId !== undefined ? 'BRANCH_ADMIN_ASSIGNED' : 'BRANCH_UPDATED',
        resource: 'Branch',
        detail: dto.adminId !== undefined ? `Branch ${updated.name} assigned to ${updated.admin?.email || 'unassigned'}` : `Updated branch ${updated.name}`,
      },
    });
    return updated;
  }

  remove(id: number) {
    return this.prisma.branch.delete({ where: { id } });
  }
}
