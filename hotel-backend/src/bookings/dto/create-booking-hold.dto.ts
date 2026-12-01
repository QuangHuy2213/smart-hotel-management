import { BadRequestException } from '@nestjs/common';
import { Type } from 'class-transformer';
import {
  IsArray,
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsEmail,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { RoomRepresentativeDto } from './booking-guest.dto.js';

export class RoomSelectionDto {
  @IsUUID('4')
  roomTypeId!: string;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(10)
  roomCount: number = 1;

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

// Chuẩn hóa payload mới và giữ tương thích với payload một hạng phòng.
export function getBookingRoomSelections(input: {
  selections?: RoomSelectionDto[];
  roomTypeId: string;
  roomCount?: number;
  adults?: number;
  children?: number;
}): RoomSelectionDto[] {
  const selections = input.selections === undefined ? [{
    roomTypeId: input.roomTypeId,
    roomCount: input.roomCount ?? 1,
    adults: input.adults ?? 1,
    children: input.children ?? 0,
  }] : input.selections;
  if (!Array.isArray(selections) || selections.length < 1 ||
      selections.length > 10) {
    throw new BadRequestException('Chọn từ 1 đến 10 hạng phòng');
  }
  const ids = new Set<string>();
  let total = 0;
  for (const item of selections) {
    if (!item || typeof item.roomTypeId !== 'string' || !item.roomTypeId ||
        ids.has(item.roomTypeId) ||
        !Number.isInteger(item.roomCount) || item.roomCount < 1 ||
        item.roomCount > 10 || !Number.isInteger(item.adults) ||
        item.adults < 1 || item.adults > 20 ||
        !Number.isInteger(item.children) || item.children < 0 ||
        item.children > 20) {
      throw new BadRequestException('Hạng phòng, số phòng hoặc số khách không hợp lệ');
    }
    ids.add(item.roomTypeId);
    total += item.roomCount;
  }
  if (total > 10) {
    throw new BadRequestException('Mỗi đơn đặt tối đa 10 phòng');
  }
  return selections;
}

export class CreateBookingHoldDto {
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(10)
  @ArrayUnique((item: RoomSelectionDto | null) => item?.roomTypeId)
  @ValidateNested({ each: true })
  @Type(() => RoomSelectionDto)
  selections?: RoomSelectionDto[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  @ValidateNested({ each: true })
  @Type(() => RoomRepresentativeDto)
  roomGuests?: RoomRepresentativeDto[];
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @ArrayUnique()
  @IsUUID('4', { each: true })
  savedTravellerIds?: string[];
  @IsOptional() @IsInt() @Min(0) expectedCancellationPolicyVersion?: number;

  @ValidateIf((_object, value) => value !== undefined)
  @Matches(/^\d{1,13}(\.\d{1,2})?$/)
  expectedSubtotal?: string;

  @ValidateIf((_object, value) => value !== undefined)
  @Matches(/^[A-Za-z0-9_-]{4,24}$/)
  voucherCode?: string;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(10)
  roomCount: number = 1;

  @IsUUID('4')
  roomTypeId!: string;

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
  adults!: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(20)
  children: number = 0;

  @IsString()
  @MinLength(2)
  @MaxLength(120)
  guestName!: string;

  @IsEmail()
  @MaxLength(255)
  guestEmail!: string;

  @IsString()
  @Matches(/^\+?[0-9]{9,15}$/, {
    message: 'Số điện thoại không hợp lệ',
  })
  guestPhone!: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  specialRequest?: string;
}