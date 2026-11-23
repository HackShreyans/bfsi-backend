import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsDateString, IsInt, IsOptional, IsString } from 'class-validator';

export class SubmitDayCloseDto {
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

  @ApiProperty({ example: '2026-05-28' })
  @IsDateString()
  closeDate: string;

  @ApiPropertyOptional({ example: 'All collections and disbursements verified' })
  @IsOptional()
  @IsString()
  notes?: string;
}
