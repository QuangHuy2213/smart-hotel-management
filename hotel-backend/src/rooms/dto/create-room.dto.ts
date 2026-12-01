import { Type } from 'class-transformer';
import {
  IsArray, ArrayMaxSize, ArrayUnique, IsUrl, IsDateString, Matches,
  IsBoolean,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { RoomStatus } from '../../generated/prisma/client.js';

export class CreateRoomDto {
  @IsUUID('4')
  hotelId!: string;

  @IsUUID('4')
  roomTypeId!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(30)
  roomNumber!: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(-10)
  @Max(200)
  floor?: number;

  @IsOptional()
  @IsEnum(RoomStatus)
  status: RoomStatus = RoomStatus.AVAILABLE;

  @IsOptional()
  @IsBoolean()
  isActive: boolean = true;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  displayName?: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  zone?: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  notes?: string;

  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  @IsDateString({ strict: true })
  inServiceDate?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  @ArrayUnique()
  @IsUrl({ protocols: ['http', 'https'], require_protocol: true }, { each: true })
  imageUrls?: string[];
}