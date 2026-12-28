import { Type } from 'class-transformer';
import {
  IsEnum,
  IsInt,
  IsOptional,
  IsIn,
  Max,
  Min,
} from 'class-validator';
import { BookingStatus } from '../../generated/prisma/client.js';

export class QueryMyBookingsDto {
  @IsOptional()
  @IsEnum(BookingStatus, {
    message: 'Trạng thái booking không hợp lệ',
  })
  status?: BookingStatus;

  @IsOptional()
  @IsIn(['CURRENT', 'COMPLETED', 'CLOSED'])
  group?: 'CURRENT' | 'COMPLETED' | 'CLOSED';

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page: number = 1;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  limit: number = 10;
}