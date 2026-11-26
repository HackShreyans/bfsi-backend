import { ApiPropertyOptional, ApiProperty } from '@nestjs/swagger';
import { IsArray, IsDateString, IsEnum, IsInt, IsNumber, IsOptional, IsString, Max, Min } from 'class-validator';

export class ImportLoanDto {
  @ApiProperty() @IsInt() @Min(1) marketId: number;
  @ApiPropertyOptional({ description: 'Required for admins: the manager who will own this loan.' }) @IsOptional() @IsInt() @Min(1) managerId?: number;

  @ApiPropertyOptional({ description: 'Use an existing customer (without an active loan) instead of creating one.' }) @IsOptional() @IsInt() @Min(1) existingCustomerId?: number;
  @ApiPropertyOptional() @IsOptional() @IsString() fullName?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() shopName?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() phone?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() address?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() aadhaarNo?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() panNo?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() ckycNumber?: string;
  @ApiPropertyOptional({ enum: ['LOW', 'MEDIUM', 'HIGH'] }) @IsOptional() @IsEnum(['LOW', 'MEDIUM', 'HIGH']) riskCategory?: 'LOW' | 'MEDIUM' | 'HIGH';

  @ApiProperty({ example: '2026-10-01' }) @IsDateString() startDate: string;
  @ApiProperty({ example: 10000 }) @IsNumber() @Min(1) principal: number;
  @ApiProperty({ example: 12000 }) @IsNumber() @Min(1) totalReceivable: number;
  @ApiProperty({ example: 50 }) @IsInt() @Min(1) @Max(365) totalDays: number;
  @ApiPropertyOptional({ description: 'Defaults to total repayable ÷ days (2 decimals).' }) @IsOptional() @IsNumber() @Min(0.01) dailyInstallment?: number;
  @ApiPropertyOptional() @IsOptional() @IsNumber() @Min(0) processingFee?: number;
  @ApiPropertyOptional() @IsOptional() @IsNumber() @Min(0) otherCharges?: number;
  @ApiProperty({ example: 2400, description: 'Total collected before the app (installments only).' }) @IsNumber() @Min(0) collectedAmount: number;
  @ApiProperty({ example: 2 }) @IsInt() @Min(0) gapDays: number;
  @ApiPropertyOptional({ example: ['2026-10-05', '2026-10-12'], description: 'Exact gap dates. When given, paid days fill the other dates.' })
  @IsOptional() @IsArray() @IsDateString({}, { each: true }) gapDates?: string[];
  @ApiPropertyOptional() @IsOptional() @IsString() notes?: string;
}
