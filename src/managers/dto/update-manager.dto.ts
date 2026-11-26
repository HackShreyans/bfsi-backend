import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsInt, IsNumber, IsOptional, IsString, Min } from 'class-validator';

export class UpdateManagerDto {
  @ApiPropertyOptional({ example: 1 })
  @IsOptional()
  @IsInt()
  branchId?: number;

  @ApiPropertyOptional({ example: 75000, description: 'Cash in hand on the day the manager starts using the app. Locked after the first day close.' })
  @IsOptional()
  @IsNumber()
  @Min(0)
  openingCash?: number;

  @ApiPropertyOptional({ example: 'Counted cash at go-live' })
  @IsOptional()
  @IsString()
  openingCashNote?: string;
}
