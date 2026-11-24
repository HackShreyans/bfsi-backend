import { Controller, Get, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Roles } from '../common/decorators/roles.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { LoanRiskService } from './loan-risk.service';

@ApiTags('loan-risk')
@ApiBearerAuth('access-token')
@Controller('loan-risk')
@Roles('SUPER_ADMIN', 'ADMIN', 'MANAGER')
export class LoanRiskController {
  constructor(private readonly service: LoanRiskService) {}

  @Get('summary')
  summary(@CurrentUser() user: any) {
    return this.service.summary(user);
  }

  /** Runs the classification now (it also runs automatically every hour). */
  @Post('classify')
  @Roles('SUPER_ADMIN', 'ADMIN')
  classify() {
    return this.service.classifyAll();
  }
}
