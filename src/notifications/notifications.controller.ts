import { Body, Controller, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { NotificationsService } from './notifications.service';
import { Roles } from '../common/decorators/roles.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';

@ApiTags('notifications')
@ApiBearerAuth('access-token')
@Controller('notifications')
@Roles('SUPER_ADMIN', 'ADMIN', 'MANAGER', 'AGENT')
export class NotificationsController {
  constructor(private readonly notificationsService: NotificationsService) {}

  @Get()
  list(@Query('userId') userId: string, @CurrentUser() user: any) {
    const role = user.role?.name || user.role;
    const canInspectOthers = ['SUPER_ADMIN', 'ADMIN'].includes(role);
    return this.notificationsService.listForUser(canInspectOthers && userId ? Number(userId) : user.id);
  }

  @Post()
  create(@Body() body: { userId: number; title: string; message: string; meta?: any }) {
    return this.notificationsService.create(body);
  }

  @Patch(':id/read')
  markRead(@Param('id') id: string) {
    return this.notificationsService.markRead(Number(id));
  }
}
