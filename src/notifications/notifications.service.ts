import { Injectable } from '@nestjs/common';
import { PrismaService } from '../shared/prisma.service';

@Injectable()
export class NotificationsService {
  constructor(private readonly prisma: PrismaService) {}

  create(data: { userId: number; title: string; message: string; meta?: any }) {
    return this.prisma.notification.create({ data });
  }

  listForUser(userId: number) {
    return this.prisma.notification.findMany({ where: { userId }, orderBy: { createdAt: 'desc' } });
  }

  markRead(id: number) {
    return this.prisma.notification.update({ where: { id }, data: { read: true } });
  }
}
