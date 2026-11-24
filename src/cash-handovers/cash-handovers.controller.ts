import { Body, Controller, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Roles } from '../common/decorators/roles.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { CashHandoversService } from './cash-handovers.service';

@ApiTags('cash-handovers')
@ApiBearerAuth('access-token')
@Controller('cash-handovers')
@Roles('MANAGER', 'AGENT', 'ADMIN', 'SUPER_ADMIN')
export class CashHandoversController {
  constructor(private readonly service: CashHandoversService) {}

  /** Head-office cash control: collected vs verified cash per agent. */
  @Get('summary')
  @Roles('SUPER_ADMIN', 'ADMIN', 'MANAGER')
  summary(@CurrentUser() user: any, @Query() query: { startDate?: string; endDate?: string; branchId?: string }) {
    return this.service.summary(user, query);
  }

  @Get()
  list(@Query() query: { managerId?: string; agentId?: string; startDate?: string; endDate?: string }, @CurrentUser() user: any) {
    return this.service.list(query, user);
  }

  @Post()
  @Roles('AGENT')
  submit(@Body() body: { submittedAmount: number; handoverDate: string; notes?: string }, @CurrentUser() user: any) {
    return this.service.submit(body, user);
  }

  @Patch(':id/verify')
  @Roles('MANAGER')
  verify(@Param('id') id: string, @Body() body: { verifiedAmount: number; notes?: string }, @CurrentUser() user: any) {
    return this.service.verify(Number(id), body, user);
  }

  @Patch(':id/reject')
  @Roles('MANAGER')
  reject(@Param('id') id: string, @Body() body: { notes?: string }, @CurrentUser() user: any) {
    return this.service.reject(Number(id), body, user);
  }
}
