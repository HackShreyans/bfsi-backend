import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsDateString, IsEnum, IsInt, IsNumber, IsOptional, IsString, Max, Min } from 'class-validator';
import { PaymentModeDto, TransactionStatusDto } from './create-money-transaction.dto';

export class UpdateMoneyTransactionDto {
  @ApiPropertyOptional({ example: 500 })
  @IsOptional()
  @IsNumber()
  @Min(0)
  amount?: number;

  @ApiPropertyOptional({ example: 25 })
  @IsOptional()
  @IsNumber()
  @Min(0)
  latePaymentCharge?: number;

  @ApiPropertyOptional({ enum: PaymentModeDto, example: PaymentModeDto.CASH })
  @IsOptional()
  @IsEnum(PaymentModeDto)
  paymentMode?: PaymentModeDto;

  @ApiPropertyOptional({ example: '2026-05-25' })
  @IsOptional()
  @IsDateString()
  entryDate?: string;

  @ApiPropertyOptional({ example: 16 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(365)
  collectionDay?: number;

  @ApiPropertyOptional({ example: 1 })
  @IsOptional()
  @IsInt()
  @Min(1)
  agentId?: number;

  @ApiPropertyOptional({ example: false })
  @IsOptional()
  @IsBoolean()
  isGap?: boolean;

  @ApiPropertyOptional({ example: 60 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(365)
  totalDays?: number;

  @ApiPropertyOptional({ example: 36000 })
  @IsOptional()
  @IsNumber()
  @Min(1)
  totalReceivable?: number;

  @ApiPropertyOptional({ example: 500 })
  @IsOptional()
  @IsNumber()
  @Min(1)
  dailyInstallment?: number;

  @ApiPropertyOptional({ example: 'Daily collection' })
  @IsOptional()
  @IsString()
  purpose?: string;

  @ApiPropertyOptional({ example: 'Receipt verified' })
  @IsOptional()
  @IsString()
  notes?: string;

  @ApiPropertyOptional({ enum: TransactionStatusDto, example: TransactionStatusDto.COMPLETED })
  @IsOptional()
  @IsEnum(TransactionStatusDto)
  status?: TransactionStatusDto;
}
