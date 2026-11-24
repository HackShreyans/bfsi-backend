import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsDateString, IsEnum, IsInt, IsNumber, IsOptional, IsString, Max, Min } from 'class-validator';

export enum MoneyFlowTypeDto {
  SEND = 'SEND',
  RECEIVE = 'RECEIVE',
}

export enum PaymentModeDto {
  CASH = 'CASH',
  UPI = 'UPI',
  BANK_TRANSFER = 'BANK_TRANSFER',
  CHEQUE = 'CHEQUE',
}

export enum TransactionStatusDto {
  PENDING = 'PENDING',
  COMPLETED = 'COMPLETED',
  CANCELLED = 'CANCELLED',
}

export class CreateMoneyTransactionDto {
  @ApiProperty({ enum: MoneyFlowTypeDto, example: MoneyFlowTypeDto.RECEIVE })
  @IsEnum(MoneyFlowTypeDto)
  type: MoneyFlowTypeDto;

  @ApiProperty({ example: 1 })
  @IsInt()
  @Min(1)
  shopOwnerId: number;

  @ApiPropertyOptional({ example: 1 })
  @IsOptional()
  @IsInt()
  @Min(1)
  loanAccountId?: number;

  @ApiProperty({ example: 1 })
  @IsInt()
  @Min(1)
  managerId: number;

  @ApiPropertyOptional({ example: 1 })
  @IsOptional()
  @IsInt()
  @Min(1)
  agentId?: number;

  @ApiProperty({ example: 1 })
  @IsInt()
  @Min(1)
  marketId: number;

  @ApiProperty({ example: 500 })
  @IsNumber()
  @Min(0)
  amount: number;

  @ApiPropertyOptional({ example: 25, description: 'Optional overdue charge collected separately from loan repayment.' })
  @IsOptional()
  @IsNumber()
  @Min(0)
  latePaymentCharge?: number;

  @ApiProperty({ enum: PaymentModeDto, example: PaymentModeDto.CASH })
  @IsEnum(PaymentModeDto)
  paymentMode: PaymentModeDto;

  @ApiProperty({ example: '2026-05-25' })
  @IsDateString()
  entryDate: string;

  @ApiPropertyOptional({ example: 16 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(365)
  collectionDay?: number;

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

  @ApiPropertyOptional({ example: 500 })
  @IsOptional()
  @IsNumber()
  @Min(0)
  processingFee?: number;

  @ApiPropertyOptional({ example: 0 })
  @IsOptional()
  @IsNumber()
  @Min(0)
  otherCharges?: number;

  @ApiPropertyOptional({ example: '2026-07-24' })
  @IsOptional()
  @IsDateString()
  kfsAcknowledgedAt?: string;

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

  @ApiPropertyOptional({ example: false, description: 'Customer pays the full outstanding balance now; the loan closes after verification.' })
  @IsOptional()
  @IsBoolean()
  isPayoff?: boolean;
}
