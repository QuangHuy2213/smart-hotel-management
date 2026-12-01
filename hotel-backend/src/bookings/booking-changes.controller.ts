import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { Transform, Type } from 'class-transformer';
import {
  IsEnum,
  IsInt,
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
import { BookingChangeStatus, UserRole } from '../generated/prisma/client.js';
import { BookingChangesService } from './booking-changes.service.js';

export class PreviewBookingChangeDto {
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  checkIn!: string;

  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  checkOut!: string;
}

export class CreateBookingChangeDto extends PreviewBookingChangeDto {
  @IsUUID('4')
  requestId!: string;

  @IsString()
  @Matches(/^[a-f0-9]{64}$/)
  expectedQuoteHash!: string;

  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @MinLength(5)
  @MaxLength(500)
  reason!: string;
}

export class QueryBookingChangesDto {
  @IsOptional()
  @IsUUID('4')
  bookingId?: string;

  @IsOptional()
  @IsUUID('4')
  hotelId?: string;

  @IsOptional()
  @IsEnum(BookingChangeStatus)
  status?: BookingChangeStatus;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  page = 1;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  limit = 10;
}

export class DecideBookingChangeDto {
  @IsString()
  @Matches(/^(APPROVE|REJECT)$/)
  action!: 'APPROVE' | 'REJECT';

  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @MinLength(5)
  @MaxLength(500)
  reason!: string;

  @IsInt()
  @Min(0)
  expectedRevision!: number;
}

@Controller('booking-change-requests')
@UseGuards(JwtAuthGuard, RolesGuard)
export class BookingChangesController {
  constructor(private readonly changes: BookingChangesService) {}

  @Get('mine')
  @Roles(UserRole.CUSTOMER)
  mine(@CurrentUser() actor: AuthenticatedUser, @Query() query: QueryBookingChangesDto) {
    return this.changes.list(actor, query, true);
  }

  @Get('management')
  @Roles(UserRole.ADMIN, UserRole.STAFF)
  management(
    @CurrentUser() actor: AuthenticatedUser,
    @Query() query: QueryBookingChangesDto,
  ) {
    return this.changes.list(actor, query, false);
  }

  @Post('preview/:bookingId')
  @HttpCode(HttpStatus.OK)
  @Roles(UserRole.CUSTOMER)
  preview(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('bookingId', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body() dto: PreviewBookingChangeDto,
  ) {
    return this.changes.preview(actor, id, dto);
  }

  @Post('bookings/:bookingId')
  @Roles(UserRole.CUSTOMER)
  create(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('bookingId', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body() dto: CreateBookingChangeDto,
  ) {
    return this.changes.create(actor, id, dto);
  }

  @Patch(':id/cancel')
  @Roles(UserRole.CUSTOMER)
  cancel(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
  ) {
    return this.changes.cancel(actor, id);
  }

  @Patch(':id/decision')
  @Roles(UserRole.STAFF)
  decide(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body() dto: DecideBookingChangeDto,
  ) {
    return this.changes.decide(actor, id, dto);
  }
}