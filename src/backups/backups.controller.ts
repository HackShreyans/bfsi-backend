import { Body, Controller, Get, Param, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { BackupsService } from './backups.service';
import { Roles } from '../common/decorators/roles.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';

@ApiTags('backups')
@ApiBearerAuth('access-token')
@Controller('backups')
@Roles('SUPER_ADMIN')
export class BackupsController {
  constructor(private readonly backupsService: BackupsService) {}

  @Get()
  list() {
    return this.backupsService.listSnapshots();
  }

  @Post()
  create(@Body() body: { label?: string }, @CurrentUser() user: any) {
    return this.backupsService.createFullBackup(body.label, user.id);
  }

  @Get(':id')
  findOne(@Param('id') id: string) {
    return this.backupsService.findSnapshot(Number(id));
  }

  @Post(':id/restore')
  restoreSnapshot(@Param('id') id: string, @CurrentUser() user: any) {
    return this.backupsService.restoreFromSnapshot(Number(id), user.id);
  }

  @Post('restore-json')
  restoreJson(@Body() body: { payload: Record<string, unknown> }, @CurrentUser() user: any) {
    return this.backupsService.restorePayload(body.payload, user.id);
  }
}
