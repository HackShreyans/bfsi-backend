import { Module } from '@nestjs/common';
import { PrismaService } from '../shared/prisma.service';
import { MoneyTransactionsController } from './money-transactions.controller';
import { MoneyTransactionsService } from './money-transactions.service';

@Module({
  controllers: [MoneyTransactionsController],
  providers: [MoneyTransactionsService, PrismaService],
  exports: [MoneyTransactionsService],
})
export class MoneyTransactionsModule {}
