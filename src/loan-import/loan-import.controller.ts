import { Body, Controller, Get, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Roles } from '../common/decorators/roles.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { ImportLoanDto } from './dto/import-loan.dto';
import { LoanImportService } from './loan-import.service';

@ApiTags('loan-import')
@ApiBearerAuth('access-token')
@Controller('loan-import')
@Roles('ADMIN', 'MANAGER')
export class LoanImportController {
  constructor(private readonly service: LoanImportService) {}

  /** Shows how the collected money and gap days will be split into days. Saves nothing. */
  @Post('preview')
  preview(@Body() body: ImportLoanDto) {
    return this.service.preview(body);
  }

  /** CSV template (columns + two example rows). */
  @Get('template')
  template() {
    return { csv: this.service.template(), columns: LoanImportService.CSV_COLUMNS };
  }

  /** Bulk upload from CSV. dryRun: true checks every row and saves nothing. */
  @Post('bulk')
  bulk(@Body() body: { csv: string; dryRun?: boolean }, @CurrentUser() user: any) {
    return this.service.bulk(body, user);
  }

  @Post()
  import(@Body() body: ImportLoanDto, @CurrentUser() user: any) {
    return this.service.importLoan(body, user);
  }
}
