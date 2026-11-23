import { Body, Controller, Delete, Get, Param, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { AccountingSourceType, CashMovementType } from '@prisma/client';
import { Roles } from '../common/decorators/roles.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { AccountingLedgerService } from './accounting-ledger.service';

@ApiTags('accounting-ledger')
@ApiBearerAuth('access-token')
@Controller('accounting-ledger')
@Roles('SUPER_ADMIN', 'ADMIN', 'MANAGER')
export class AccountingLedgerController {
  constructor(private readonly service: AccountingLedgerService) {}

  @Get('vouchers')
  list(
    @CurrentUser() user: any,
    @Query('branchId') branchId?: string,
    @Query('managerId') managerId?: string,
    @Query('marketId') marketId?: string,
    @Query('startDate') startDate?: string,
    @Query('endDate') endDate?: string,
    @Query('sourceType') sourceType?: AccountingSourceType,
  ) {
    return this.service.listForUser({ branchId, managerId, marketId, startDate, endDate, sourceType }, user);
  }

  @Get('reconciliation')
  reconciliation(@CurrentUser() user: any, @Query('date') date: string, @Query('managerId') managerId?: string) {
    return this.service.reconciliationForUser(date, managerId ? Number(managerId) : undefined, user);
  }

  @Get('cash-movements')
  cashMovements(@CurrentUser() user: any, @Query() query: any) {
    return this.service.listCashMovements(query, user);
  }

  @Post('cash-movements')
  @Roles('MANAGER')
  createCashMovement(@CurrentUser() user: any, @Body() body: { type: CashMovementType; amount: number; movementDate: string; marketId?: number; reference?: string; notes?: string }) {
    return this.service.createCashMovement(body, user);
  }

  @Delete('cash-movements/:id')
  @Roles('MANAGER')
  removeCashMovement(@CurrentUser() user: any, @Param('id') id: string) {
    return this.service.removeCashMovement(Number(id), user);
  }
}
