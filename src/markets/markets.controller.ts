import { Body, Controller, Delete, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { MarketsService } from './markets.service';
import { CreateMarketDto } from './dto/create-market.dto';
import { UpdateMarketDto } from './dto/update-market.dto';
import { Roles } from '../common/decorators/roles.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';

@ApiTags('markets')
@ApiBearerAuth('access-token')
@Controller('markets')
@Roles('SUPER_ADMIN', 'ADMIN', 'MANAGER')
export class MarketsController {
  constructor(private readonly marketsService: MarketsService) {}

  @Get()
  list(@CurrentUser() user: any, @Query('branchId') branchId?: string) {
    return this.marketsService.listForUser(user, branchId ? Number(branchId) : undefined);
  }

  @Get(':id')
  findOne(@Param('id') id: string, @CurrentUser() user: any) {
    return this.marketsService.findOneForUser(Number(id), user);
  }

  @Post()
  @Roles('ADMIN')
  create(@Body() body: CreateMarketDto) {
    return this.marketsService.create(body);
  }

  @Patch(':id')
  @Roles('ADMIN')
  update(@Param('id') id: string, @Body() body: UpdateMarketDto) {
    return this.marketsService.update(Number(id), body);
  }

  @Delete(':id')
  @Roles('ADMIN')
  remove(@Param('id') id: string) {
    return this.marketsService.remove(Number(id));
  }
}
