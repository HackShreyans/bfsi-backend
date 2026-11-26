import { Module } from '@nestjs/common';
import { PrismaService } from '../shared/prisma.service';
import { LoanImportController } from './loan-import.controller';
import { LoanImportService } from './loan-import.service';

@Module({ controllers: [LoanImportController], providers: [LoanImportService, PrismaService] })
export class LoanImportModule {}
