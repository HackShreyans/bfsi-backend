import { Body, Controller, Delete, Get, Param, Patch, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { ManagersService } from './managers.service';
import { CreateManagerDto } from './dto/create-manager.dto';
import { UpdateManagerDto } from './dto/update-manager.dto';
import { Roles } from '../common/decorators/roles.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';

@ApiTags('managers')
@ApiBearerAuth('access-token')
@Controller('managers')
@Roles('SUPER_ADMIN', 'ADMIN')
export class ManagersController {
  constructor(private readonly managersService: ManagersService) {}

  @Get()
  list() {
    return this.managersService.list();
  }

  @Get(':id')
  findOne(@Param('id') id: string) {
    return this.managersService.findOne(Number(id));
  }

  @Post()
  @Roles('ADMIN')
  create(@Body() body: CreateManagerDto) {
    return this.managersService.create(body);
  }

  @Patch(':id')
  @Roles('ADMIN')
  update(@Param('id') id: string, @Body() body: UpdateManagerDto, @CurrentUser() user: any) {
    return this.managersService.update(Number(id), body, user?.id);
  }

  @Delete(':id')
  @Roles('ADMIN')
  remove(@Param('id') id: string) {
    return this.managersService.remove(Number(id));
  }
}
