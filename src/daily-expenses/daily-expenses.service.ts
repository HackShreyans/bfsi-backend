import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../shared/prisma.service';
import { CreateDailyExpenseDto } from './dto/create-daily-expense.dto';
import { FilterDailyExpenseDto } from './dto/filter-daily-expense.dto';
import { businessDateKey, assertNotFutureDate, startOfBusinessDay } from '../common/business-date';

@Injectable()
export class DailyExpensesService {
  constructor(private readonly prisma: PrismaService) {}

  private money(value: number) {
    return Number(value || 0).toFixed(2);
  }

  private dayRange(input: string | Date) {
    const start = new Date(input);
    start.setHours(0, 0, 0, 0);
    const end = new Date(start);
    end.setHours(23, 59, 59, 999);
    return { start, end };
  }

  private async ensureDayOpen(managerId: number, expenseDate: string | Date, marketId?: number | null) {
    const { start, end } = this.dayRange(expenseDate);
    const closed = await this.prisma.dayClose.findFirst({
      where: {
        managerId,
        OR: marketId ? [{ marketId }, { marketId: null }] : [{ marketId: null }],
        closeDate: { gte: start, lte: end },
        status: { in: ['SUBMITTED', 'APPROVED'] },
      },
    });
    if (closed) throw new BadRequestException('This day is already closed. Expenses are read-only after day close is submitted.');
  }

  async create(dto: CreateDailyExpenseDto) {
    assertNotFutureDate(dto.expenseDate, 'Expense date');
    const manager = await this.prisma.manager.findUnique({ where: { id: dto.managerId }, include: { branch: true } });
    if (!manager) throw new NotFoundException('Manager not found.');
    if (manager.branchId !== dto.branchId) throw new BadRequestException('Manager is not assigned to this branch.');
    if (dto.marketId) {
      const market = await this.prisma.market.findFirst({ where: { id: dto.marketId, branchId: dto.branchId } });
      if (!market) throw new BadRequestException('Market does not belong to this branch.');
    }

    await this.ensureDayOpen(dto.managerId, dto.expenseDate, dto.marketId);

    return this.prisma.dailyExpense.create({
      data: {
        managerId: dto.managerId,
        branchId: dto.branchId,
        marketId: dto.marketId,
        category: dto.category,
        amount: this.money(dto.amount),
        expenseDate: new Date(dto.expenseDate),
        paidTo: dto.paidTo,
        notes: dto.notes,
      },
      include: { manager: { include: { user: true } }, branch: true, market: true },
    });
  }

  private async ownManager(user: any) {
    if (user?.role !== 'MANAGER') return null;
    const manager = await this.prisma.manager.findUnique({ where: { userId: user.id }, select: { id: true, branchId: true } });
    if (!manager) throw new NotFoundException('Manager profile not found.');
    return manager;
  }

  async createForUser(dto: CreateDailyExpenseDto, user: any) {
    const manager = await this.ownManager(user);
    return this.create(manager ? { ...dto, managerId: manager.id, branchId: manager.branchId } : dto);
  }

  list(filters: FilterDailyExpenseDto) {
    const where: Prisma.DailyExpenseWhereInput = {};
    if (filters.managerId) where.managerId = Number(filters.managerId);
    if (filters.branchId) where.branchId = Number(filters.branchId);
    if (filters.marketId) where.marketId = Number(filters.marketId);
    if (filters.startDate || filters.endDate) {
      const endDate = filters.endDate ? new Date(filters.endDate) : undefined;
      endDate?.setHours(23, 59, 59, 999);
      where.expenseDate = {
        ...(filters.startDate ? { gte: startOfBusinessDay(filters.startDate) } : {}),
        ...(endDate ? { lte: endDate } : {}),
      };
    }

    return this.prisma.dailyExpense.findMany({
      where,
      orderBy: { expenseDate: 'desc' },
      include: { manager: { include: { user: true } }, branch: true, market: true },
    });
  }

  async listForUser(filters: FilterDailyExpenseDto, user: any) {
    const manager = await this.ownManager(user);
    if (manager) return this.list({ ...filters, managerId: manager.id, branchId: String(manager.branchId) });
    const records = await this.list(filters);
    const role = user?.role?.name || user?.role;
    if (!['ADMIN', 'SUPER_ADMIN'].includes(String(role)) || !records.length) return records;
    const start = filters.startDate ? new Date(filters.startDate) : new Date(Math.min(...records.map((item) => item.expenseDate.getTime())));
    start.setHours(0, 0, 0, 0);
    const end = filters.endDate ? new Date(filters.endDate) : new Date(Math.max(...records.map((item) => item.expenseDate.getTime())));
    end.setHours(23, 59, 59, 999);
    const closes = await this.prisma.dayClose.findMany({
      where: {
        status: { in: ['SUBMITTED', 'APPROVED'] },
        closeDate: { gte: start, lte: end },
        ...(filters.branchId ? { branchId: Number(filters.branchId) } : {}),
        ...(filters.managerId ? { managerId: Number(filters.managerId) } : {}),
        ...(filters.marketId ? { OR: [{ marketId: Number(filters.marketId) }, { marketId: null }] } : {}),
      },
      select: { managerId: true, marketId: true, closeDate: true },
    });
    return records.filter((record) => closes.some((close) =>
      close.managerId === record.managerId &&
      (!close.marketId || close.marketId === record.marketId) &&
      businessDateKey(close.closeDate) === businessDateKey(record.expenseDate),
    ));
  }

  async remove(id: number) {
    const expense = await this.prisma.dailyExpense.findUnique({ where: { id } });
    if (!expense) throw new NotFoundException('Expense not found.');
    await this.ensureDayOpen(expense.managerId, expense.expenseDate, expense.marketId);
    return this.prisma.dailyExpense.delete({ where: { id } });
  }

  async removeForUser(id: number, user: any) {
    const manager = await this.ownManager(user);
    if (manager) {
      const expense = await this.prisma.dailyExpense.findFirst({ where: { id, managerId: manager.id, branchId: manager.branchId } });
      if (!expense) throw new NotFoundException('Expense not found under this manager.');
    }
    return this.remove(id);
  }
}
