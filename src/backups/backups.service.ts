import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../shared/prisma.service';

const tableOrder = [
  'role',
  'permission',
  'rolePermission',
  'user',
  'branch',
  'market',
  'manager',
  'agent',
  'userSession',
  'shopOwner',
  'loanAccount',
  'moneyTransaction',
  'dayClose',
  'dailyExpense',
  'agentCashHandover',
  'cashMovement',
  'accountingVoucher',
  'accountingLedgerLine',
  'entryEditRequest',
  'auditLog',
  'notification',
] as const;

const clearOrder = [...tableOrder, 'backupSnapshot'].reverse();
const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value));

@Injectable()
export class BackupsService {
  constructor(private readonly prisma: PrismaService) {}

  async buildPayload() {
    const payload: Record<string, unknown[]> = {};

    for (const table of tableOrder) {
      payload[table] = clone(await (this.prisma as any)[table].findMany());
    }

    return {
      version: 1,
      exportedAt: new Date().toISOString(),
      tables: payload,
    };
  }

  async createFullBackup(label = `Manual backup ${new Date().toISOString()}`, createdById?: number) {
    const payload = await this.buildPayload();
    const snapshot = await this.prisma.backupSnapshot.create({
      data: {
        type: 'FULL',
        label,
        payload: payload as unknown as Prisma.InputJsonValue,
        ...(createdById ? { createdById } : {}),
      },
      select: { id: true, type: true, label: true, createdById: true, createdAt: true },
    });
    await this.prisma.auditLog.create({
      data: {
        userId: createdById,
        action: 'BACKUP_CREATED',
        resource: 'BackupSnapshot',
        detail: `Created full backup ${snapshot.label}`,
      },
    });
    return snapshot;
  }

  async createDayCloseSnapshot(label: string, payload: Record<string, unknown>, createdById?: number) {
    const snapshot = await this.prisma.backupSnapshot.create({
      data: {
        type: 'DAY_CLOSE',
        label,
        payload: clone(payload) as Prisma.InputJsonValue,
        ...(createdById ? { createdById } : {}),
      },
    });
    await this.prisma.auditLog.create({
      data: {
        userId: createdById,
        action: 'DAY_CLOSE_SNAPSHOT_CREATED',
        resource: 'BackupSnapshot',
        detail: label,
      },
    });
    return snapshot;
  }

  listSnapshots() {
    return this.prisma.backupSnapshot.findMany({
      orderBy: { createdAt: 'desc' },
      select: { id: true, type: true, label: true, createdById: true, createdAt: true, createdBy: { select: { fullName: true, email: true } } },
    });
  }

  async findSnapshot(id: number) {
    const snapshot = await this.prisma.backupSnapshot.findUnique({
      where: { id },
      include: { createdBy: { select: { fullName: true, email: true } } },
    });
    if (!snapshot) throw new NotFoundException('Backup snapshot not found.');
    return snapshot;
  }

  async restoreFromSnapshot(id: number, actorId?: number) {
    const snapshot = await this.findSnapshot(id);
    return this.restorePayload(snapshot.payload as Record<string, unknown>, actorId, snapshot.label);
  }

  async restorePayload(payload: Record<string, unknown>, actorId?: number, label?: string) {
    const tables = (payload as any)?.tables;
    if (!tables || typeof tables !== 'object') throw new BadRequestException('Valid backup payload is required.');

    await this.prisma.$transaction(async (tx) => {
      for (const table of clearOrder) {
        await (tx as any)[table].deleteMany();
      }

      for (const table of tableOrder) {
        const rows = Array.isArray(tables[table]) ? tables[table].map((row: Record<string, unknown>) => {
          if (table !== 'user') return row;
          const { plainPassword: _discardedLegacyPassword, ...safeUser } = row;
          return safeUser;
        }) : [];
        if (rows.length) {
          await (tx as any)[table].createMany({ data: rows });
        }
      }
    }, { timeout: 30000 });

    await this.prisma.auditLog.create({
      data: {
        userId: actorId,
        action: 'BACKUP_RESTORED',
        resource: 'BackupSnapshot',
        detail: `Restored ${label || 'JSON backup'} exported at ${(payload as any)?.exportedAt || 'unknown time'}`,
      },
    });

    return { restored: true, restoredAt: new Date().toISOString() };
  }
}
