import { Injectable } from '@nestjs/common';
import { PrismaService } from '../shared/prisma.service';
import { startOfBusinessDay } from '../common/business-date';

@Injectable()
export class AuditService {
  constructor(private readonly prisma: PrismaService) {}

  create(log: { userId: number; action: string; resource: string; detail?: string; ipAddress?: string; userAgent?: string }) {
    return this.prisma.auditLog.create({ data: log });
  }

  list(filters?: { userId?: string; resource?: string; action?: string; startDate?: string; endDate?: string }) {
    const where: any = {};
    if (filters?.userId) where.userId = Number(filters.userId);
    if (filters?.resource) where.resource = { contains: filters.resource };
    if (filters?.action) where.action = { contains: filters.action };
    if (filters?.startDate || filters?.endDate) {
      const endDate = filters.endDate ? new Date(filters.endDate) : undefined;
      endDate?.setHours(23, 59, 59, 999);
      where.createdAt = {
        ...(filters.startDate ? { gte: startOfBusinessDay(filters.startDate) } : {}),
        ...(endDate ? { lte: endDate } : {}),
      };
    }

    return this.prisma.auditLog.findMany({ where, orderBy: { createdAt: 'desc' }, include: { user: true }, take: 300 });
  }
}
