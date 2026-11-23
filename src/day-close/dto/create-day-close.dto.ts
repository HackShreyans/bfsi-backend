import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsDateString, IsInt, IsNumber, IsOptional, IsString } from 'class-validator';

export class CreateDayCloseDto {
  @ApiProperty({ example: 1 })
  @IsInt()
  managerId: number;

  @ApiProperty({ example: 1 })
  @IsInt()
  branchId: number;

  @ApiPropertyOptional({ example: 1 })
  @IsOptional()
  @IsInt()
  marketId?: number;

  @ApiProperty({ example: '2026-05-25' })
  @IsDateString()
  closeDate: string;

  @ApiProperty({ example: 24500 })
  @IsNumber()
  openingCash: number;

  @ApiProperty({ example: 32000 })
  @IsNumber()
  sentAmount: number;

  @ApiProperty({ example: 48750 })
  @IsNumber()
  receivedAmount: number;

  @ApiPropertyOptional({ example: 1250 })
  @IsOptional()
  @IsNumber()
  expenseAmount?: number;

  @ApiProperty({ example: 41250 })
  @IsNumber()
  handoverAmount: number;

  @ApiPropertyOptional({ example: 'Cash verified by branch office' })
  @IsOptional()
  @IsString()
  notes?: string;
}
