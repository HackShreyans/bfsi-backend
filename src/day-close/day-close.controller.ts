import { Body, Controller, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CreateDayCloseDto } from './dto/create-day-close.dto';
import { SubmitDayCloseDto } from './dto/submit-day-close.dto';
import { DayCloseService } from './day-close.service';
import { Roles } from '../common/decorators/roles.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';

@ApiTags('day-close')
@ApiBearerAuth('access-token')
@Controller('day-close')
@Roles('SUPER_ADMIN', 'ADMIN', 'MANAGER')
export class DayCloseController {
  constructor(private readonly dayCloseService: DayCloseService) {}

  @Get()
  list(
    @CurrentUser() user: any,
    @Query('managerId') managerId?: string,
    @Query('branchId') branchId?: string,
    @Query('marketId') marketId?: string,
    @Query('startDate') startDate?: string,
    @Query('endDate') endDate?: string,
  ) {
    return this.dayCloseService.listForUser({ managerId, branchId, marketId, startDate, endDate }, user);
  }

  @Post()
  @Roles('MANAGER')
  create(@Body() body: CreateDayCloseDto, @CurrentUser() user: any) {
    return this.dayCloseService.createForUser(body, user);
  }

  @Post('submit-daily')
  @Roles('MANAGER')
  submitDaily(@Body() body: SubmitDayCloseDto, @CurrentUser() user: any) {
    return this.dayCloseService.submitDailyForUser(body, user);
  }

  @Patch(':id/submit')
  @Roles('MANAGER')
  submit(@Param('id') id: string, @CurrentUser() user: any) {
    return this.dayCloseService.submitForUser(Number(id), user);
  }

  @Patch(':id/approve')
  @Roles('ADMIN')
  approve(@Param('id') id: string) {
    return this.dayCloseService.approve(Number(id));
  }
}
