import { Module } from '@nestjs/common';
import { PrismaService } from '../shared/prisma.service';
import { LoanRiskController } from './loan-risk.controller';
import { LoanRiskService } from './loan-risk.service';

@Module({
  controllers: [LoanRiskController],
  providers: [LoanRiskService, PrismaService],
  exports: [LoanRiskService],
})
export class LoanRiskModule {}
