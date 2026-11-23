import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsDateString, IsEnum, IsNumber, IsOptional, IsString } from 'class-validator';

export enum TransactionTypeDto {
  COLLECTION = 'COLLECTION',
  SENT = 'SENT',
}

export enum PaymentModeDto {
  CASH = 'CASH',
  CHEQUE = 'CHEQUE',
  ONLINE = 'ONLINE',
  UPI = 'UPI',
  TRANSFER = 'TRANSFER',
}

export enum TransactionStatusDto {
  PENDING = 'PENDING',
  COMPLETED = 'COMPLETED',
  FAILED = 'FAILED',
}

export class CreateTransactionDto {
  @ApiProperty({ example: 1 })
  @IsNumber()
  branchId: number;

  @ApiProperty({ example: 1 })
  @IsNumber()
  managerId: number;

  @ApiProperty({ example: 'Rahul Sharma' })
  @IsString()
  customerName: string;

  @ApiProperty({ example: '9988776655' })
  @IsString()
  customerPhone: string;

  @ApiProperty({ example: 24000 })
  @IsNumber()
  amount: number;

  @ApiProperty({ enum: TransactionTypeDto })
  @IsEnum(TransactionTypeDto)
  transactionType: TransactionTypeDto;

  @ApiProperty({ enum: PaymentModeDto })
  @IsEnum(PaymentModeDto)
  paymentMode: PaymentModeDto;

  @ApiProperty({ enum: TransactionStatusDto })
  @IsEnum(TransactionStatusDto)
  status: TransactionStatusDto;

  @ApiProperty({ example: 'Collector A' })
  @IsString()
  collectedBy: string;

  @ApiPropertyOptional({ example: 'Sent to central vault' })
  @IsOptional()
  @IsString()
  notes?: string;

  @ApiPropertyOptional({ example: '2026-05-25T14:30:00Z' })
  @IsOptional()
  @IsDateString()
  createdAt?: string;
}
