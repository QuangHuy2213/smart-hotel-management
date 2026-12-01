import { Type } from 'class-transformer';
import {
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { BookingStatus } from '../../generated/prisma/client.js';

export class ManagementQueryBookingsDto {
  @IsOptional()
  @IsEnum(BookingStatus, {
    message: 'Trạng thái booking không hợp lệ',
  })
  status?: BookingStatus;

  @IsOptional()
  @IsUUID('4')
  hotelId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  search?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page: number = 1;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit: number = 20;
}