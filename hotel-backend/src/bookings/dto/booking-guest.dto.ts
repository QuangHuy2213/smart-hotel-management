import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsDateString,
  IsEmail,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  MinLength,
  ValidateIf,
  ValidateNested,
} from 'class-validator';

export class RoomRepresentativeDto {
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  guestName!: string;

  @ValidateIf((_object, value) => value !== '')
  @IsEmail()
  @MaxLength(255)
  guestEmail!: string;

  @IsString()
  @Matches(/^\+?[0-9]{9,15}$/)
  guestPhone!: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  specialRequest?: string;
}

export class UpdateRoomRepresentativeDto extends RoomRepresentativeDto {
  @IsUUID('4')
  detailId!: string;
}

export class UpdateBookingRepresentativesDto {
  @IsDateString({ strict: true })
  expectedUpdatedAt!: string;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(10)
  @ValidateNested({ each: true })
  @Type(() => UpdateRoomRepresentativeDto)
  rooms!: UpdateRoomRepresentativeDto[];

  @IsUUID('4')
  primaryDetailId!: string;
}