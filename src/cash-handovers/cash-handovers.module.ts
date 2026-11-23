import { Module } from '@nestjs/common';
import { PrismaService } from '../shared/prisma.service';
import { CashHandoversController } from './cash-handovers.controller';
import { CashHandoversService } from './cash-handovers.service';

@Module({
  controllers: [CashHandoversController],
  providers: [CashHandoversService, PrismaService],
})
export class CashHandoversModule {}
