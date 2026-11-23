import { Body, Controller, Get, Param, Patch } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { RolesPermissionsService } from './roles-permissions.service';
import { Roles } from '../common/decorators/roles.decorator';

@ApiTags('roles-permissions')
@ApiBearerAuth('access-token')
@Controller('roles-permissions')
@Roles('SUPER_ADMIN')
export class RolesPermissionsController {
  constructor(private readonly service: RolesPermissionsService) {}

  @Get('roles')
  listRoles() {
    return this.service.listRoles();
  }

  @Get('permissions')
  listPermissions() {
    return this.service.listPermissions();
  }

  @Patch('roles/:id/permissions')
  updateRolePermissions(@Param('id') id: string, @Body() body: { permissions: string[] }) {
    return this.service.updateRolePermissions(Number(id), body.permissions || []);
  }
}
