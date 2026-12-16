import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsArray,
  ArrayMinSize,
  ArrayMaxSize,
  ArrayUnique,
  ValidateNested,
  IsEnum,
  IsIn,
  IsInt,
  IsISO8601,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import { Roles } from '../auth/decorators/roles.decorator.js';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { RolesGuard } from '../auth/guards/roles.guard.js';
import type { AuthenticatedUser } from '../auth/interfaces/auth-user.interface.js';
import { UserRole, VoucherDiscountType } from '../generated/prisma/client.js';
import { RoomSelectionDto } from '../bookings/dto/create-booking-hold.dto.js';
import { VouchersService } from './vouchers.service.js';

class VoucherTermsDto {
  @IsString() @MinLength(2) @MaxLength(150) @Matches(/\S/) title!: string;
  @IsEnum(VoucherDiscountType) discountType!: VoucherDiscountType;
  @Matches(/^\d{1,12}(\.\d{1,2})?$/) discountValue!: string;
  @Matches(/^\d{1,12}(\.\d{1,2})?$/) minSubtotal!: string;
  @IsOptional() @Matches(/^\d{1,12}(\.\d{1,2})?$/) maxDiscount?: string | null;
  @IsInt() @Min(1) @Max(30) minNights!: number;
  @IsISO8601({ strict: true }) startsAt!: string;
  @IsISO8601({ strict: true }) endsAt!: string;
  @IsInt() @Min(1) @Max(1000000) usageLimit!: number;
  @IsInt() @Min(1) @Max(1000000) perUserLimit!: number;
  @IsBoolean() isActive!: boolean;
}
export class CreateVoucherDto extends VoucherTermsDto {
  @IsUUID('4') hotelId!: string;
  @Matches(/^[A-Za-z0-9_-]{4,24}$/) code!: string;
}
export class UpdateVoucherDto extends VoucherTermsDto {
  @IsInt() @Min(0) revision!: number;
}
export class QueryVouchersDto {
  @IsOptional() @IsUUID('4') hotelId?: string;
  @IsOptional() @IsString() @MaxLength(100) search?: string;
  @IsOptional() @IsIn(['LIVE', 'UPCOMING', 'ENDED', 'INACTIVE']) state?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100000) page = 1;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(50) limit = 12;
}
export class PreviewVoucherDto {
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(10)
  @ArrayUnique((item: RoomSelectionDto | null) => item?.roomTypeId)
  @ValidateNested({ each: true })
  @Type(() => RoomSelectionDto)
  selections?: RoomSelectionDto[];
  @IsUUID('4') roomTypeId!: string;
  @Matches(/^[A-Za-z0-9_-]{4,24}$/) code!: string;
  @Matches(/^\d{4}-\d{2}-\d{2}$/) checkIn!: string;
  @Matches(/^\d{4}-\d{2}-\d{2}$/) checkOut!: string;
  @IsInt() @Min(1) @Max(10) roomCount!: number;
}
@Controller('vouchers')
@UseGuards(JwtAuthGuard, RolesGuard)
export class VouchersController {
  constructor(private readonly service: VouchersService) {}
  @Post('preview')
  @Roles(UserRole.CUSTOMER)
  preview(@CurrentUser() actor: AuthenticatedUser, @Body() dto: PreviewVoucherDto) {
    return this.service.preview(actor, dto);
  }
  @Get('management')
  @Roles(UserRole.ADMIN, UserRole.STAFF)
  list(@CurrentUser() actor: AuthenticatedUser, @Query() query: QueryVouchersDto) {
    return this.service.list(actor, query);
  }
  @Post()
  @Roles(UserRole.STAFF)
  create(@CurrentUser() actor: AuthenticatedUser, @Body() dto: CreateVoucherDto) {
    return this.service.create(actor, dto);
  }
  @Patch(':id')
  @Roles(UserRole.STAFF)
  update(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body() dto: UpdateVoucherDto,
  ) {
    return this.service.update(actor, id, dto);
  }
  @Delete(':id/permanent')
  @Roles(UserRole.STAFF)
  remove(@CurrentUser() actor: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string) {
    return this.service.remove(actor, id);
  }
  @Delete(':id')
  @Roles(UserRole.STAFF)
  disable(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
  ) {
    return this.service.disable(actor, id);
  }
}

class PublicVoucherQueryDto {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100000) page = 1;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(24) limit = 8;
}

// Tách controller công khai để không bỏ guard khỏi các API quản lý/preview.
@Controller('vouchers')
export class PublicVouchersController {
  constructor(private readonly service: VouchersService) {}

  @Get('hotel/:hotelId')
  listForHotel(
    @Param('hotelId', new ParseUUIDPipe({ version: '4' })) hotelId: string,
    @Query() query: PublicVoucherQueryDto,
  ) {
    return this.service.publicForHotel(hotelId, query.page, query.limit);
  }
}