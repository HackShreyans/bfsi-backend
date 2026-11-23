import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsDateString, IsEnum, IsInt, IsNotEmpty, IsOptional, IsString } from 'class-validator';
import { CustomerRiskCategory, CustomerStatus, KycStatus } from '@prisma/client';

export class CreateShopOwnerDto {
  @ApiProperty({ example: 'CUST-1001' })
  @IsString()
  @IsNotEmpty()
  customerCode: string;

  @ApiProperty({ example: 'Ramesh Kumar' })
  @IsString()
  @IsNotEmpty()
  fullName: string;

  @ApiProperty({ example: 'Ramesh Kirana Store' })
  @IsString()
  @IsNotEmpty()
  shopName: string;

  @ApiPropertyOptional({ example: '+91 98765 11111' })
  @IsOptional()
  @IsString()
  phone?: string;

  @ApiPropertyOptional({ example: 'Shop 12, Sadar Bazaar' })
  @IsOptional()
  @IsString()
  address?: string;

  @ApiPropertyOptional({ example: '1234-5678-9012' })
  @IsOptional()
  @IsString()
  aadhaarNo?: string;

  @ApiPropertyOptional({ example: 'ABCDE1234F' })
  @IsOptional()
  @IsString()
  panNo?: string;

  @ApiPropertyOptional({ example: 'Suresh Kumar' })
  @IsOptional()
  @IsString()
  referenceName?: string;

  @ApiPropertyOptional({ example: '+91 98765 22222' })
  @IsOptional()
  @IsString()
  referencePhone?: string;

  @ApiPropertyOptional({ example: 'Mahesh Kumar' })
  @IsOptional()
  @IsString()
  guarantorName?: string;

  @ApiPropertyOptional({ example: '+91 98765 33333' })
  @IsOptional()
  @IsString()
  guarantorPhone?: string;

  @ApiPropertyOptional({ enum: CustomerStatus })
  @IsOptional()
  @IsEnum(CustomerStatus)
  customerStatus?: CustomerStatus;

  @ApiPropertyOptional({ enum: KycStatus })
  @IsOptional()
  @IsEnum(KycStatus)
  kycStatus?: KycStatus;

  @ApiPropertyOptional({ enum: CustomerRiskCategory })
  @IsOptional()
  @IsEnum(CustomerRiskCategory)
  riskCategory?: CustomerRiskCategory;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  ckycNumber?: string;

  @ApiPropertyOptional({ example: '2026-07-24' })
  @IsOptional()
  @IsDateString()
  kycVerifiedAt?: string;

  @ApiPropertyOptional({ example: '2027-07-24' })
  @IsOptional()
  @IsDateString()
  kycReviewDate?: string;

  @ApiPropertyOptional({ example: '2026-07-24' })
  @IsOptional()
  @IsDateString()
  consentAt?: string;

  @ApiPropertyOptional({ example: 1 })
  @IsOptional()
  @IsInt()
  routeOrder?: number;

  @ApiProperty({ example: 1 })
  @IsInt()
  marketId: number;

  @ApiPropertyOptional({ example: 1 })
  @IsOptional()
  @IsInt()
  managerId?: number;
}
