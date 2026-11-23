import { ApiProperty } from '@nestjs/swagger';
import { IsInt, IsNotEmpty, IsOptional, IsString } from 'class-validator';

export class CreateBranchDto {
  @ApiProperty({ example: 'North City Branch' })
  @IsNotEmpty()
  @IsString()
  name: string;

  @ApiProperty({ example: 'NCB-001' })
  @IsNotEmpty()
  @IsString()
  code: string;

  @ApiProperty({ example: 'North Zone' })
  @IsOptional()
  @IsString()
  region?: string;

  @ApiProperty({ example: 'Main road, North City' })
  @IsOptional()
  @IsString()
  address?: string;

  @ApiProperty({ example: '+91 98765 43210' })
  @IsOptional()
  @IsString()
  phone?: string;

  @ApiProperty({ example: 2, required: false })
  @IsOptional()
  @IsInt()
  adminId?: number;
}
