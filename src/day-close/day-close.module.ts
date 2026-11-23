import { Module } from '@nestjs/common';
import { BackupsService } from '../backups/backups.service';
import { PrismaService } from '../shared/prisma.service';
import { DayCloseController } from './day-close.controller';
import { DayCloseService } from './day-close.service';
import { AccountingLedgerModule } from '../accounting-ledger/accounting-ledger.module';

@Module({
  imports: [AccountingLedgerModule],
  controllers: [DayCloseController],
  providers: [DayCloseService, PrismaService, BackupsService],
})
export class DayCloseModule {}
