import { Body, Controller, Delete, Get, Param, Patch, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { UsersService } from './users.service';
import { CreateUserDto } from './dto/create-user.dto';
import { UpdateUserDto } from './dto/update-user.dto';
import { Roles } from '../common/decorators/roles.decorator';
import { ResetPasswordDto } from './dto/reset-password.dto';
import { CurrentUser } from '../common/decorators/current-user.decorator';

@ApiTags('users')
@ApiBearerAuth('access-token')
@Controller('users')
@Roles('SUPER_ADMIN', 'ADMIN')
export class UsersController {
  constructor(private readonly usersService: UsersService) {}

  @Get()
  findAll() {
    return this.usersService.list();
  }

  @Get('sessions/active')
  @Roles('SUPER_ADMIN', 'ADMIN')
  sessions() {
    return this.usersService.sessions();
  }

  @Get(':id')
  findOne(@Param('id') id: string) {
    return this.usersService.findById(Number(id));
  }

  @Post()
  create(@Body() body: CreateUserDto, @CurrentUser() actor: any) {
    return this.usersService.create(body, actor);
  }

  @Patch(':id')
  update(@Param('id') id: string, @Body() body: UpdateUserDto, @CurrentUser() actor: any) {
    return this.usersService.update(Number(id), body, actor);
  }

  @Patch(':id/reset-password')
  resetPassword(@Param('id') id: string, @Body() body: ResetPasswordDto, @CurrentUser() user: any) {
    return this.usersService.resetPassword(Number(id), body.password, user.id, user);
  }

  @Patch(':id/force-logout')
  @Roles('SUPER_ADMIN', 'ADMIN')
  forceLogout(@Param('id') id: string, @CurrentUser() actor: any) {
    return this.usersService.forceLogout(Number(id), actor);
  }

  @Delete(':id')
  remove(@Param('id') id: string, @CurrentUser() actor: any) {
    return this.usersService.delete(Number(id), actor);
  }
}
