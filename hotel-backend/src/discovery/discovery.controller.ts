import {
  Body, Controller, Get, Header, Param, ParseUUIDPipe, Patch, Query, Req, UseGuards,
} from '@nestjs/common';
import { Transform, Type } from 'class-transformer';
import {
  IsDateString, IsIn, IsInt, IsNumber, IsOptional, IsString,
  Matches, Max, MaxLength, Min, MinLength, ValidateIf,
} from 'class-validator';
import type { Request } from 'express';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import { Roles } from '../auth/decorators/roles.decorator.js';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { RolesGuard } from '../auth/guards/roles.guard.js';
import type { AuthenticatedUser } from '../auth/interfaces/auth-user.interface.js';
import { UserRole } from '../generated/prisma/client.js';
import { DiscoveryService } from './discovery.service.js';

export class DiscoveryQueryDto {
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  @IsDateString({ strict: true })
  checkIn!: string;

  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  @IsDateString({ strict: true })
  checkOut!: string;

  @Type(() => Number) @IsInt() @Min(1) @Max(20)
  adults: number = 2;

  @Type(() => Number) @IsInt() @Min(0) @Max(20)
  children: number = 0;

  @Type(() => Number) @IsInt() @Min(1) @Max(10)
  roomCount: number = 1;

  @IsOptional() @IsString() @MaxLength(120)
  search?: string;

  @IsOptional() @IsString() @MaxLength(20)
  provinceCode?: string;

  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(5)
  starRating?: number;

  @IsOptional() @Type(() => Number) @IsNumber() @Min(0) @Max(5)
  minRating?: number;

  @IsOptional() @Type(() => Number) @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0) @Max(1000000000000)
  minPrice?: number;

  @IsOptional() @Type(() => Number) @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0) @Max(1000000000000)
  maxPrice?: number;

  @IsOptional() @IsString() @MaxLength(500)
  amenities?: string;

  @IsOptional() @Type(() => Number) @IsNumber() @Min(-90) @Max(90)
  lat?: number;

  @IsOptional() @Type(() => Number) @IsNumber() @Min(-180) @Max(180)
  lng?: number;

  @IsOptional() @Type(() => Number) @IsNumber() @Min(.1) @Max(50)
  radiusKm?: number;

  @IsOptional() @Type(() => Number) @IsNumber() @Min(.1) @Max(50)
  maxCenterKm?: number;

  @IsOptional() @Type(() => Number) @IsNumber() @Min(-90) @Max(90)
  north?: number;

  @IsOptional() @Type(() => Number) @IsNumber() @Min(-90) @Max(90)
  south?: number;

  @IsOptional() @Type(() => Number) @IsNumber() @Min(-180) @Max(180)
  east?: number;

  @IsOptional() @Type(() => Number) @IsNumber() @Min(-180) @Max(180)
  west?: number;

  @IsIn(['RECOMMENDED', 'PRICE_ASC', 'PRICE_DESC', 'RATING', 'DISTANCE'])
  sort: 'RECOMMENDED' | 'PRICE_ASC' | 'PRICE_DESC' | 'RATING' | 'DISTANCE' = 'RECOMMENDED';

  @Type(() => Number) @IsInt() @Min(1) @Max(10000)
  page: number = 1;

  @Type(() => Number) @IsInt() @Min(1) @Max(30)
  limit: number = 12;
}

export class PlaceTextDto {
  @IsString() @MinLength(2) @MaxLength(120)
  query!: string;
}

export class NearbyDto {
  @IsIn(['CONVENIENCE', 'MARKET', 'FOOD', 'FUN', 'SIGHTS', 'TRANSIT', 'HEALTH'])
  category: string = 'CONVENIENCE';

  @Type(() => Number) @IsInt() @Min(100) @Max(10000)
  radius: number = 1500;
}

export class RouteDto {
  @Type(() => Number) @IsNumber() @Min(-90) @Max(90)
  lat!: number;

  @Type(() => Number) @IsNumber() @Min(-180) @Max(180)
  lng!: number;

  @IsIn(['WALK', 'DRIVE'])
  mode: 'WALK' | 'DRIVE' = 'WALK';
}

export class CenterDto {
  @IsIn(['SET', 'CLEAR'])
  action!: 'SET' | 'CLEAR';

  @IsInt() @Min(0)
  expectedRevision!: number;

  @ValidateIf((dto: CenterDto) => dto.action === 'SET')
  @Transform(({ value }: { value: unknown }) => typeof value === 'string' ? value.trim() : value)
  @IsString() @MinLength(2) @MaxLength(180)
  name?: string;

  @ValidateIf((dto: CenterDto) => dto.action === 'SET')
  @IsNumber() @Min(-90) @Max(90)
  lat?: number;

  @ValidateIf((dto: CenterDto) => dto.action === 'SET')
  @IsNumber() @Min(-180) @Max(180)
  lng?: number;
}

@Controller('discovery')
export class DiscoveryController {
  constructor(private readonly discovery: DiscoveryService) {}

  @Get('hotels')
  search(@Query() query: DiscoveryQueryDto) {
    return this.discovery.search(query);
  }

  @Get('options')
  options() { return this.discovery.options(); }

  @Get('places')
  @Header('Cache-Control', 'no-store')
  places(@Query() query: PlaceTextDto, @Req() request: Request) {
    return this.discovery.places(query.query, request.ip ?? 'unknown');
  }

  @Get('hotels/:id/location')
  location(@Param('id', new ParseUUIDPipe({ version: '4' })) id: string) {
    return this.discovery.location(id);
  }

  @Get('hotels/:id/nearby')
  @Header('Cache-Control', 'no-store')
  nearby(@Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Query() query: NearbyDto, @Req() request: Request) {
    return this.discovery.nearby(id, query, request.ip ?? 'unknown');
  }

  @Get('hotels/:id/route')
  @Header('Cache-Control', 'no-store')
  route(@Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Query() query: RouteDto, @Req() request: Request) {
    return this.discovery.route(id, query, request.ip ?? 'unknown');
  }

  @Get('centers')
  @UseGuards(JwtAuthGuard, RolesGuard) @Roles(UserRole.ADMIN)
  centers(@CurrentUser() actor: AuthenticatedUser) {
    return this.discovery.centers(actor);
  }

  @Patch('centers/:code')
  @UseGuards(JwtAuthGuard, RolesGuard) @Roles(UserRole.ADMIN)
  center(@CurrentUser() actor: AuthenticatedUser, @Param('code') code: string,
    @Body() dto: CenterDto) {
    return this.discovery.saveCenter(actor, code, dto);
  }
}