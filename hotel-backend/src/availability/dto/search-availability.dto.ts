import { Type } from 'class-transformer';
import {
  IsInt,
  IsUUID,
  Matches,
  Max,
  Min,
} from 'class-validator';

export class SearchAvailabilityDto {
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(10)
  roomCount: number = 1;

  @IsUUID('4')
  hotelId!: string;

  @Matches(/^\d{4}-\d{2}-\d{2}$/, {
    message: 'checkIn phải có định dạng YYYY-MM-DD',
  })
  checkIn!: string;

  @Matches(/^\d{4}-\d{2}-\d{2}$/, {
    message: 'checkOut phải có định dạng YYYY-MM-DD',
  })
  checkOut!: string;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(20)
  adults: number = 1;

  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(20)
  children: number = 0;
}