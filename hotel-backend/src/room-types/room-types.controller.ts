import {
  ArrayNotEmpty,
  ArrayUnique,
  IsArray,
  IsIn,
  IsInt,
  IsOptional,
  Matches,
  Min,
  Max,
} from 'class-validator';
import { RateCalendarService } from './rate-calendar.service.js';
import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import { Roles } from '../auth/decorators/roles.decorator.js';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { RolesGuard } from '../auth/guards/roles.guard.js';
import type { AuthenticatedUser } from '../auth/interfaces/auth-user.interface.js';
import { UserRole } from '../generated/prisma/client.js';
import { CreateRoomTypeDto } from './dto/create-room-type.dto.js';
import { UpdateRoomTypeDto } from './dto/update-room-type.dto.js';
import { RoomTypesService } from './room-types.service.js';

class RateCalendarQueryDto {
  @Matches(/^\d{4}-\d{2}-\d{2}$/) from!: string;
  @Matches(/^\d{4}-\d{2}-\d{2}$/) to!: string;
}
class ChangeNightRatesDto extends RateCalendarQueryDto {
  @IsArray()
  @ArrayNotEmpty()
  @ArrayUnique()
  @IsInt({ each: true })
  @Min(0, { each: true })
  @Max(6, { each: true })
  weekdays!: number[];
  @IsIn(['SET', 'RESET']) operation!: 'SET' | 'RESET';
  @IsOptional() @Matches(/^\d{1,12}(\.\d{1,2})?$/) price?: string;
  @IsInt() @Min(0) expectedVersion!: number;
}

@Controller('room-types')
export class RoomTypesController {
  constructor(
    private readonly roomTypesService: RoomTypesService,
    private readonly rates: RateCalendarService,
  ) {}

  @Get('management/:id/rates')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN, UserRole.STAFF)
  getRates(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Query() query: RateCalendarQueryDto,
  ) {
    return this.rates.calendar(actor, id, query.from, query.to);
  }

  @Put(':id/rates')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.STAFF)
  setRates(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body() dto: ChangeNightRatesDto,
  ) {
    return this.rates.change(actor, id, dto);
  }

  @Get('admin/hotel/:hotelId')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN)
  findAllForAdmin(
    @CurrentUser() user: AuthenticatedUser,
    @Param('hotelId', new ParseUUIDPipe({ version: '4' })) hotelId: string,
  ) {
    return this.roomTypesService.findAllForAdmin(user, hotelId);
  }

  @Get('management/hotel/:hotelId')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN, UserRole.STAFF)
  findAllForManagement(
    @CurrentUser() user: AuthenticatedUser,
    @Param('hotelId', new ParseUUIDPipe({ version: '4' })) hotelId: string,
  ) {
    return this.roomTypesService.findAllForManagement(user, hotelId);
  }

  @Get('management/:id')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN, UserRole.STAFF)
  findOneForManagement(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
  ) {
    return this.roomTypesService.findOneForManagement(user, id);
  }

  @Get('hotel/:hotelId')
  findAllByHotel(@Param('hotelId', new ParseUUIDPipe({ version: '4' })) hotelId: string) {
    return this.roomTypesService.findAllByHotel(hotelId);
  }

  @Post()
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.STAFF)
  create(@CurrentUser() user: AuthenticatedUser, @Body() dto: CreateRoomTypeDto) {
    return this.roomTypesService.create(user, dto);
  }

  @Patch(':id')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.STAFF)
  update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body() dto: UpdateRoomTypeDto,
  ) {
    return this.roomTypesService.update(user, id, dto);
  }

  @Delete(':id')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.STAFF)
  softDelete(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
  ) {
    return this.roomTypesService.softDelete(user, id);
  }

  @Get(':id')
  findOne(@Param('id', new ParseUUIDPipe({ version: '4' })) id: string) {
    return this.roomTypesService.findOne(id);
  }
}