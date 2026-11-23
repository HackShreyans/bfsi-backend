import { Module } from '@nestjs/common';
import { PrismaService } from '../shared/prisma.service';
import { MoneyTransactionsController } from './money-transactions.controller';
import { MoneyTransactionsService } from './money-transactions.service';
import { AccountingLedgerModule } from '../accounting-ledger/accounting-ledger.module';

@Module({
  imports: [AccountingLedgerModule],
  controllers: [MoneyTransactionsController],
  providers: [MoneyTransactionsService, PrismaService],
  exports: [MoneyTransactionsService],
})
export class MoneyTransactionsModule {}
