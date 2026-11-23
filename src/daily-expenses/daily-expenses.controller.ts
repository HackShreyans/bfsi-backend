import { Body, Controller, Delete, Get, Param, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Roles } from '../common/decorators/roles.decorator';
import { DailyExpensesService } from './daily-expenses.service';
import { CreateDailyExpenseDto } from './dto/create-daily-expense.dto';
import { FilterDailyExpenseDto } from './dto/filter-daily-expense.dto';
import { CurrentUser } from '../common/decorators/current-user.decorator';

@ApiTags('daily-expenses')
@ApiBearerAuth('access-token')
@Controller('daily-expenses')
@Roles('SUPER_ADMIN', 'ADMIN', 'MANAGER')
export class DailyExpensesController {
  constructor(private readonly dailyExpensesService: DailyExpensesService) {}

  @Get()
  list(@Query() query: FilterDailyExpenseDto, @CurrentUser() user: any) {
    return this.dailyExpensesService.listForUser(query, user);
  }

  @Post()
  @Roles('MANAGER', 'ADMIN')
  create(@Body() body: CreateDailyExpenseDto, @CurrentUser() user: any) {
    return this.dailyExpensesService.createForUser(body, user);
  }

  @Delete(':id')
  @Roles('MANAGER', 'ADMIN')
  remove(@Param('id') id: string, @CurrentUser() user: any) {
    return this.dailyExpensesService.removeForUser(Number(id), user);
  }
}
