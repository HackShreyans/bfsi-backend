import { Controller, Get, Param, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { ReportsService } from './reports.service';
import { Roles } from '../common/decorators/roles.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';

@ApiTags('reports')
@ApiBearerAuth('access-token')
@Controller('reports')
@Roles('SUPER_ADMIN', 'ADMIN', 'MANAGER')
export class ReportsController {
  constructor(private readonly reportsService: ReportsService) {}

  @Get('admin-summary')
  adminSummary(
    @CurrentUser() user: any,
    @Query('branchId') branchId?: string,
    @Query('marketId') marketId?: string,
    @Query('startDate') startDate?: string,
    @Query('endDate') endDate?: string,
  ) {
    return this.reportsService.adminSummaryForUser({ branchId, marketId, startDate, endDate }, user);
  }

  @Get('branch-market-summary')
  branchMarketSummary(
    @CurrentUser() user: any,
    @Query('branchId') branchId?: string,
    @Query('marketId') marketId?: string,
    @Query('startDate') startDate?: string,
    @Query('endDate') endDate?: string,
  ) {
    return this.reportsService.branchMarketSummaryForUser({ branchId, marketId, startDate, endDate }, user);
  }

  @Get('daily-audit-summary')
  dailyAuditSummary(
    @CurrentUser() user: any,
    @Query('branchId') branchId?: string,
    @Query('managerId') managerId?: string,
    @Query('date') date?: string,
  ) {
    return this.reportsService.dailyAuditSummaryForUser({ branchId, managerId, date }, user);
  }

  /** Money in the market (running loans incl. those added from before the app). */
  @Get('portfolio')
  portfolio(@CurrentUser() user: any, @Query('branchId') branchId?: string) {
    return this.reportsService.portfolio({ branchId }, user);
  }

  @Get('daily-cash-flow')
  dailyCashFlow(
    @CurrentUser() user: any,
    @Query('branchId') branchId?: string,
    @Query('managerId') managerId?: string,
    @Query('date') date?: string,
  ) {
    return this.reportsService.dailyCashFlowForUser({ branchId, managerId, date }, user);
  }

  @Get('market-totals')
  marketTotals(@CurrentUser() user: any, @Query('managerId') managerId?: string) {
    return this.reportsService.marketTotalsForUser(Number(managerId) || undefined, user);
  }

  @Get('manager-dashboard/:managerId')
  managerDashboard(@Param('managerId') managerId: string, @CurrentUser() user: any) {
    return this.reportsService.managerDashboardForUser(Number(managerId), user);
  }
}
