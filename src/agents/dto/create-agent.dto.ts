import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsEmail, IsInt, IsNotEmpty, IsOptional, IsString, Min, MinLength, IsArray } from 'class-validator';

export class CreateAgentDto {
  @ApiProperty({ example: 'Amit Collector' })
  @IsString()
  @IsNotEmpty()
  fullName: string;

  @ApiProperty({ example: 'agent@marketfinance.local' })
  @IsEmail()
  email: string;

  @ApiPropertyOptional({ example: '+91 98765 11111' })
  @IsOptional()
  @IsString()
  phone?: string;

  @ApiProperty({ example: 'Agent@1234' })
  @IsString()
  @MinLength(6)
  password: string;

  @ApiProperty({ example: 1 })
  @IsInt()
  managerId: number;

  @ApiPropertyOptional({ example: 1, description: 'Market assigned to this agent for collection route' })
  @IsOptional()
  @IsInt()
  @Min(1)
  marketId?: number;

  @ApiPropertyOptional({ example: [1, 2], description: 'All markets this agent collects in. Replaces the current assignment.' })
  @IsOptional()
  @IsArray()
  @IsInt({ each: true })
  @Min(1, { each: true })
  marketIds?: number[];
}
