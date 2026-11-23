import { Module } from '@nestjs/common';
import { DailyExpensesController } from './daily-expenses.controller';
import { DailyExpensesService } from './daily-expenses.service';
import { PrismaService } from 'src/shared/prisma.service';

@Module({
  controllers: [DailyExpensesController],
  providers: [DailyExpensesService, PrismaService],
})
export class DailyExpensesModule {}
