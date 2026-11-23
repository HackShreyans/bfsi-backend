import { Body, Controller, Delete, Get, Param, Patch, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { BranchesService } from './branches.service';
import { CreateBranchDto } from './dto/create-branch.dto';
import { UpdateBranchDto } from './dto/update-branch.dto';
import { Roles } from '../common/decorators/roles.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';

@ApiTags('branches')
@ApiBearerAuth('access-token')
@Controller('branches')
@Roles('SUPER_ADMIN', 'ADMIN')
export class BranchesController {
  constructor(private readonly branchesService: BranchesService) {}

  @Get()
  list() {
    return this.branchesService.list();
  }

  @Get(':id')
  findOne(@Param('id') id: string) {
    return this.branchesService.findOne(Number(id));
  }

  @Post()
  @Roles('ADMIN')
  create(@Body() body: CreateBranchDto) {
    return this.branchesService.create(body);
  }

  @Patch(':id')
  update(@Param('id') id: string, @Body() body: UpdateBranchDto, @CurrentUser() user: any) {
    return this.branchesService.update(Number(id), body, user.id);
  }

  @Delete(':id')
  @Roles('ADMIN')
  remove(@Param('id') id: string) {
    return this.branchesService.remove(Number(id));
  }
}
