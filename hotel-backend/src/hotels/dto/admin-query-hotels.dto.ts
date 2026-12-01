import { IsEnum, IsOptional } from 'class-validator';
import { HotelStatus } from '../../generated/prisma/client.js';
import { QueryHotelsDto } from './query-hotels.dto.js';

export class AdminQueryHotelsDto extends QueryHotelsDto {
  @IsOptional()
  @IsEnum(HotelStatus)
  status?: HotelStatus;
}