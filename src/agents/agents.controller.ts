import { Body, Controller, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { AgentsService } from './agents.service';
import { CreateAgentDto } from './dto/create-agent.dto';
import { UpdateAgentDto } from './dto/update-agent.dto';
import { Roles } from '../common/decorators/roles.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';

@ApiTags('agents')
@ApiBearerAuth('access-token')
@Controller('agents')
@Roles('ADMIN', 'MANAGER')
export class AgentsController {
  constructor(private readonly agentsService: AgentsService) {}

  @Get()
  list(@CurrentUser() user: any, @Query('managerId') managerId?: string) {
    return this.agentsService.listForUser(user, managerId ? Number(managerId) : undefined);
  }

  @Post()
  @Roles('MANAGER')
  create(@Body() body: CreateAgentDto, @CurrentUser() user: any) {
    return this.agentsService.createForUser(body, user);
  }

  @Patch(':id')
  @Roles('MANAGER')
  update(@Param('id') id: string, @Body() body: UpdateAgentDto, @CurrentUser() user: any) {
    return this.agentsService.updateForUser(Number(id), body, user);
  }
}
