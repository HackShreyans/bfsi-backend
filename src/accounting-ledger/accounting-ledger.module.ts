import { Module } from '@nestjs/common';
import { PrismaService } from '../shared/prisma.service';
import { AccountingLedgerController } from './accounting-ledger.controller';
import { AccountingLedgerService } from './accounting-ledger.service';

@Module({
  controllers: [AccountingLedgerController],
  providers: [AccountingLedgerService, PrismaService],
  exports: [AccountingLedgerService],
})
export class AccountingLedgerModule {}
