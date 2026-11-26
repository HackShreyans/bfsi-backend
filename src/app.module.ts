import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ConfigModule } from '@nestjs/config';
import { AuthModule } from './auth/auth.module';
import { UsersModule } from './users/users.module';
import { BranchesModule } from './branches/branches.module';
import { ManagersModule } from './managers/managers.module';
import { MarketsModule } from './markets/markets.module';
import { AgentsModule } from './agents/agents.module';
import { ShopOwnersModule } from './shop-owners/shop-owners.module';
import { MoneyTransactionsModule } from './money-transactions/money-transactions.module';
import { DailyExpensesModule } from './daily-expenses/daily-expenses.module';
import { DayCloseModule } from './day-close/day-close.module';
import { ReportsModule } from './reports/reports.module';
import { AuditModule } from './audit/audit.module';
import { NotificationsModule } from './notifications/notifications.module';
import { RolesPermissionsModule } from './roles-permissions/roles-permissions.module';
import { BackupsModule } from './backups/backups.module';
import { HealthModule } from './health/health.module';
import { CashHandoversModule } from './cash-handovers/cash-handovers.module';
import { AccountingLedgerModule } from './accounting-ledger/accounting-ledger.module';
import { PrismaService } from './shared/prisma.service';
import { RedisService } from './shared/redis.service';
import { getEnvFilePath } from './config/env';
import { JwtAuthGuard } from './common/guards/jwt-auth.guard';
import { RolesGuard } from './common/guards/roles.guard';
import { LoanRiskModule } from './loan-risk/loan-risk.module';
import { LoanImportModule } from './loan-import/loan-import.module';

@Module({
  imports: [
    LoanImportModule,
    LoanRiskModule,
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: [getEnvFilePath(), '.env'],
    }),
    AuthModule,
    UsersModule,
    BranchesModule,
    ManagersModule,
    MarketsModule,
    AgentsModule,
    ShopOwnersModule,
    MoneyTransactionsModule,
    DailyExpensesModule,
    DayCloseModule,
    ReportsModule,
    AuditModule,
    NotificationsModule,
    RolesPermissionsModule,
    BackupsModule,
    HealthModule,
    CashHandoversModule,
    AccountingLedgerModule,
  ],
  providers: [
    PrismaService,
    RedisService,
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
  ],
  exports: [PrismaService, RedisService],
})
export class AppModule {}
