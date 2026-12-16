import {
  Body,
  Controller,
  Get,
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
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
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
import {
  SupportCategory,
  SupportPriority,
  SupportState,
  UserRole,
} from '../generated/prisma/client.js';
import { BookingSupportService } from './booking-support.service.js';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

export class CreateBookingSupportDto {
  @IsUUID('4') requestId!: string;
  @IsUUID('4') bookingId!: string;
  @Transform(trim) @IsString() @MinLength(5) @MaxLength(180) subject!: string;
  @Transform(trim) @IsString() @MinLength(10) @MaxLength(4000) content!: string;
  @IsEnum(SupportCategory) category!: SupportCategory;
  @IsEnum(SupportPriority) priority!: SupportPriority;
}

export class QueryBookingSupportDto {
  @IsOptional() @IsUUID('4') bookingId?: string;
  @IsOptional() @IsEnum(SupportState) state?: SupportState;
  @IsOptional() @IsIn(['ACTIVE', 'HISTORY']) view?: 'ACTIVE' | 'HISTORY';
  @IsOptional() @IsEnum(SupportCategory) category?: SupportCategory;
  @IsOptional() @IsEnum(SupportPriority) priority?: SupportPriority;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(80) search?: string;
  @Type(() => Number) @IsInt() @Min(1) @Max(100000) page = 1;
  @Type(() => Number) @IsInt() @Min(1) @Max(50) limit = 10;
}

export class SupportMessagesQueryDto {
  @Type(() => Number) @IsInt() @Min(0) @Max(2147483647) afterSequence = 0;
}

export class ReplyBookingSupportDto {
  @IsUUID('4') messageId!: string;
  @Transform(trim) @IsString() @MinLength(1) @MaxLength(4000) content!: string;
}

export class ChangeSupportStateDto {
  @IsUUID('4') actionId!: string;
  @IsEnum(SupportState) state!: SupportState;
  @Transform(trim) @IsString() @MinLength(5) @MaxLength(1000) reason!: string;
  @IsInt() @Min(0) @Max(2147483647) expectedRevision!: number;
  @IsOptional() @IsEnum(SupportPriority) priority?: SupportPriority;
}

@Controller('booking-support')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.CUSTOMER, UserRole.STAFF, UserRole.ADMIN)
export class BookingSupportController {
  constructor(private readonly support: BookingSupportService) {}

  @Get()
  list(@CurrentUser() actor: AuthenticatedUser, @Query() query: QueryBookingSupportDto) {
    return this.support.list(actor, query);
  }

  @Post()
  @Roles(UserRole.CUSTOMER)
  create(@CurrentUser() actor: AuthenticatedUser, @Body() dto: CreateBookingSupportDto) {
    return this.support.create(actor, dto);
  }

  @Get(':id')
  detail(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Query() query: SupportMessagesQueryDto,
  ) {
    return this.support.detail(actor, id, query.afterSequence);
  }

  @Post(':id/messages')
  @Roles(UserRole.CUSTOMER, UserRole.STAFF)
  reply(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body() dto: ReplyBookingSupportDto,
  ) {
    return this.support.reply(actor, id, dto);
  }

  @Patch(':id/state')
  @Roles(UserRole.CUSTOMER, UserRole.STAFF)
  changeState(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body() dto: ChangeSupportStateDto,
  ) {
    return this.support.changeState(actor, id, dto);
  }
}