import { ApiProperty } from '@nestjs/swagger';
import { IsEmail, IsInt, IsNotEmpty, IsNumber, IsOptional, IsString, Min, MinLength } from 'class-validator';

export class CreateManagerDto {
  @ApiProperty({ example: 'Ravi Sharma' })
  @IsString()
  @IsNotEmpty()
  fullName: string;

  @ApiProperty({ example: 'ravi.sharma@marketfinance.local' })
  @IsEmail()
  email: string;

  @ApiProperty({ example: '+91 98765 43210', required: false })
  @IsOptional()
  @IsString()
  phone?: string;

  @ApiProperty({ example: 'Finance@1234' })
  @IsString()
  @MinLength(8)
  password: string;

  @ApiProperty({ example: 1 })
  @IsInt()
  branchId: number;

  @ApiProperty({ example: 100000, required: false, description: 'Initial branch cash handed over to this manager' })
  @IsOptional()
  @IsNumber()
  @Min(0)
  openingCash?: number;
}
