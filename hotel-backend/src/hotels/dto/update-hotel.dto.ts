import { Transform, Type } from 'class-transformer';
import {
  ArrayUnique, IsArray, IsEmail, IsEnum, IsInt, IsNumber,
  IsString, IsUUID, Matches, Max, MaxLength, Min, MinLength,
  ValidateIf, ValidateNested,
} from 'class-validator';
import { HotelStatus } from '../../generated/prisma/client.js';
import { CreateHotelImageDto } from './create-hotel-image.dto.js';

const trim = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? value.trim() : value;
const email = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? value.trim().toLowerCase() : value;
const present = (_object: unknown, value: unknown): boolean => value !== undefined;

export class UpdateHotelDto {
  @ValidateIf(present)
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(20)
  provinceCode?: string;

  @ValidateIf(present)
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(20)
  districtCode?: string;

  @ValidateIf(present)
  @Transform(trim)
  @IsString()
  @MinLength(2)
  @MaxLength(180)
  name?: string;

  @ValidateIf(present)
  @Transform(trim)
  @IsString()
  description?: string;

  @ValidateIf(present)
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(5)
  starRating?: number;

  @ValidateIf(present)
  @Transform(trim)
  @IsString()
  @MinLength(5)
  @MaxLength(255)
  addressLine?: string;

  @ValidateIf(present)
  @Type(() => Number)
  @IsNumber()
  @Min(-90)
  @Max(90)
  latitude?: number;

  @ValidateIf(present)
  @Type(() => Number)
  @IsNumber()
  @Min(-180)
  @Max(180)
  longitude?: number;

  @ValidateIf(present)
  @Transform(trim)
  @IsString()
  @MaxLength(20)
  phone?: string;

  @ValidateIf(present)
  @Transform(email)
  @IsEmail()
  @MaxLength(255)
  email?: string;

  @ValidateIf(present)
  @IsString()
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/, { message: 'checkInTime phải có định dạng HH:mm' })
  checkInTime?: string;

  @ValidateIf(present)
  @IsString()
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/, { message: 'checkOutTime phải có định dạng HH:mm' })
  checkOutTime?: string;

  @ValidateIf(present)
  @IsEnum(HotelStatus)
  status?: HotelStatus;

  @ValidateIf(present)
  @IsArray()
  @ArrayUnique()
  @IsUUID('4', { each: true })
  amenityIds?: string[];

  @ValidateIf(present)
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CreateHotelImageDto)
  images?: CreateHotelImageDto[];

}