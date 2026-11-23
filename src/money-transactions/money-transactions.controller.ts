import { Body, Controller, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CreateMoneyTransactionDto } from './dto/create-money-transaction.dto';
import { FilterMoneyTransactionsDto } from './dto/filter-money-transactions.dto';
import { UpdateMoneyTransactionDto } from './dto/update-money-transaction.dto';
import { MoneyTransactionsService } from './money-transactions.service';
import { Roles } from '../common/decorators/roles.decorator';
import { Permissions } from '../common/decorators/permissions.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { CreateEditRequestDto } from './dto/create-edit-request.dto';
import { ReviewEditRequestDto } from './dto/review-edit-request.dto';

@ApiTags('money-transactions')
@ApiBearerAuth('access-token')
@Controller('money-transactions')
@Roles('SUPER_ADMIN', 'ADMIN', 'MANAGER', 'AGENT')
export class MoneyTransactionsController {
  constructor(private readonly moneyTransactionsService: MoneyTransactionsService) {}

  @Get()
  list(@Query() query: FilterMoneyTransactionsDto, @CurrentUser() user: any) {
    return this.moneyTransactionsService.listForUser(query, user);
  }

  @Get('send')
  send(@Query() query: FilterMoneyTransactionsDto, @CurrentUser() user: any) {
    return this.moneyTransactionsService.listForUser({ ...query, type: 'SEND' as any }, user);
  }

  @Get('receive')
  receive(@Query() query: FilterMoneyTransactionsDto, @CurrentUser() user: any) {
    return this.moneyTransactionsService.listForUser({ ...query, type: 'RECEIVE' as any }, user);
  }

  @Get('edit-requests')
  @Roles('SUPER_ADMIN', 'ADMIN')
  editRequests(@Query('status') status?: 'PENDING' | 'APPROVED' | 'REJECTED') {
    return this.moneyTransactionsService.listEditRequests(status);
  }

  @Get(':id')
  findOne(@Param('id') id: string, @CurrentUser() user: any) {
    return this.moneyTransactionsService.findOneForUser(Number(id), user);
  }

  @Post()
  @Roles('ADMIN', 'MANAGER', 'AGENT')
  @Permissions('money.receive')
  create(@Body() body: CreateMoneyTransactionDto, @CurrentUser() user: any) {
    return this.moneyTransactionsService.createForUser(body, user);
  }

  @Patch(':id')
  @Roles('MANAGER')
  @Permissions('money.receive')
  update(@Param('id') id: string, @Body() body: UpdateMoneyTransactionDto, @CurrentUser() user: any) {
    return this.moneyTransactionsService.updateForUser(Number(id), body, user);
  }

  @Post(':id/edit-requests')
  @Roles('MANAGER', 'AGENT')
  @Permissions('money.receive')
  createEditRequest(@Param('id') id: string, @Body() body: CreateEditRequestDto, @CurrentUser() user: any) {
    return this.moneyTransactionsService.createEditRequest(Number(id), user, body.reason, body.requestedData);
  }

  @Patch('edit-requests/:id/review')
  @Roles('SUPER_ADMIN', 'ADMIN')
  @Permissions('money.receive')
  reviewEditRequest(@Param('id') id: string, @Body() body: ReviewEditRequestDto, @CurrentUser() user: any) {
    return this.moneyTransactionsService.reviewEditRequest(Number(id), user.id, body.status, body.reviewNote);
  }
}
