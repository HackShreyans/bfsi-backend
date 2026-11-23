import { IsNotEmpty, IsObject, IsOptional, IsString } from 'class-validator';

export class CreateEditRequestDto {
  @IsNotEmpty()
  @IsString()
  reason: string;

  @IsOptional()
  @IsObject()
  requestedData?: Record<string, unknown>;
}
