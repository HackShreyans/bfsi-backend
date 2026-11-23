import { IsIn, IsOptional, IsString } from 'class-validator';

export class ReviewEditRequestDto {
  @IsIn(['APPROVED', 'REJECTED'])
  status: 'APPROVED' | 'REJECTED';

  @IsOptional()
  @IsString()
  reviewNote?: string;
}
