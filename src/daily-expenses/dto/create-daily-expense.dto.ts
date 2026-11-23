import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsDateString, IsEnum, IsInt, IsNumber, IsOptional, IsString, Min } from 'class-validator';

export enum ExpenseCategoryDto {
  PETROL = 'PETROL',
  AGENT_FOOD = 'AGENT_FOOD',
  VEGETABLE = 'VEGETABLE',
  SALARY = 'SALARY',
  ADVANCE = 'ADVANCE',
  OFFICE = 'OFFICE',
  OTHER = 'OTHER',
}

export class CreateDailyExpenseDto {
  @ApiProperty({ example: 1 })
  @IsInt()
  @Min(1)
  managerId: number;

  @ApiProperty({ example: 1 })
  @IsInt()
  @Min(1)
  branchId: number;

  @ApiPropertyOptional({ example: 1 })
  @IsOptional()
  @IsInt()
  @Min(1)
  marketId?: number;

  @ApiProperty({ enum: ExpenseCategoryDto, example: ExpenseCategoryDto.PETROL })
  @IsEnum(ExpenseCategoryDto)
  category: ExpenseCategoryDto;

  @ApiProperty({ example: 250 })
  @IsNumber()
  @Min(1)
  amount: number;

  @ApiProperty({ example: '2026-07-16' })
  @IsDateString()
  expenseDate: string;

  @ApiPropertyOptional({ example: 'Agent Ramesh' })
  @IsOptional()
  @IsString()
  paidTo?: string;

  @ApiPropertyOptional({ example: 'Petrol for morning collection route' })
  @IsOptional()
  @IsString()
  notes?: string;
}
