import { IsDateString, IsInt, IsOptional, IsString, Min } from 'class-validator';

export class FilterDailyExpenseDto {
  @IsOptional()
  @IsInt()
  @Min(1)
  managerId?: number;

  @IsOptional()
  @IsString()
  branchId?: string;

  @IsOptional()
  @IsString()
  marketId?: string;

  @IsOptional()
  @IsDateString()
  startDate?: string;

  @IsOptional()
  @IsDateString()
  endDate?: string;
}
