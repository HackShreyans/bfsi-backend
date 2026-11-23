import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsDateString, IsInt, IsNumber, IsOptional, IsString, Max, Min } from 'class-validator';

export class CreateLoanAccountDto {
  @ApiProperty({ example: 'LN-1001' })
  @IsString()
  accountNo: string;

  @ApiProperty({ example: 1 })
  @IsInt()
  shopOwnerId: number;

  @ApiProperty({ example: 30000 })
  @IsNumber()
  principalAmount: number;

  @ApiProperty({ example: 500 })
  @IsNumber()
  dailyInstallment: number;

  @ApiProperty({ example: 36000 })
  @IsNumber()
  totalReceivable: number;

  @ApiProperty({ example: 60 })
  @IsInt()
  @Min(1)
  @Max(60)
  totalDays: number;

  @ApiProperty({ example: '2026-05-25' })
  @IsDateString()
  startDate: string;

  @ApiPropertyOptional({ example: 'New market loan' })
  @IsOptional()
  @IsString()
  notes?: string;
}
