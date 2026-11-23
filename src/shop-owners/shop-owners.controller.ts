import { Body, Controller, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CreateLoanAccountDto } from './dto/create-loan-account.dto';
import { CreateShopOwnerDto } from './dto/create-shop-owner.dto';
import { UpdateShopOwnerDto } from './dto/update-shop-owner.dto';
import { ShopOwnersService } from './shop-owners.service';
import { Roles } from '../common/decorators/roles.decorator';
import { Permissions } from '../common/decorators/permissions.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';

@ApiTags('shop-owners')
@ApiBearerAuth('access-token')
@Controller('shop-owners')
@Roles('ADMIN', 'MANAGER', 'AGENT')
export class ShopOwnersController {
  constructor(private readonly shopOwnersService: ShopOwnersService) {}

  @Get()
  list(@CurrentUser() user: any, @Query('marketId') marketId?: string, @Query('managerId') managerId?: string) {
    return this.shopOwnersService.listForUser(user, {
      marketId: marketId ? Number(marketId) : undefined,
      managerId: managerId ? Number(managerId) : undefined,
    });
  }

  @Get(':id')
  findOne(@Param('id') id: string, @CurrentUser() user: any) {
    return this.shopOwnersService.findOneForUser(Number(id), user);
  }

  @Post()
  @Roles('ADMIN', 'MANAGER')
  @Permissions('shopOwners.manage')
  create(@Body() body: CreateShopOwnerDto, @CurrentUser() user: any) {
    return this.shopOwnersService.createForUser(body, user);
  }

  @Patch(':id')
  @Roles('MANAGER', 'ADMIN')
  @Permissions('shopOwners.manage')
  update(@Param('id') id: string, @Body() body: UpdateShopOwnerDto, @CurrentUser() user: any) {
    return this.shopOwnersService.updateForUser(Number(id), body, user);
  }

  @Post('loan-accounts')
  @Roles('ADMIN', 'MANAGER')
  @Permissions('money.send')
  createLoan(@Body() body: CreateLoanAccountDto, @CurrentUser() user: any) {
    return this.shopOwnersService.createLoanForUser(body, user);
  }
}
