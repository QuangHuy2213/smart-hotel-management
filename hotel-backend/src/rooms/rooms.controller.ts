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
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import { Roles } from '../auth/decorators/roles.decorator.js';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { RolesGuard } from '../auth/guards/roles.guard.js';
import type { AuthenticatedUser } from '../auth/interfaces/auth-user.interface.js';
import { UserRole } from '../generated/prisma/client.js';
import { CreateRoomDto } from './dto/create-room.dto.js';
import { QueryRoomsDto } from './dto/query-rooms.dto.js';
import { UpdateRoomStatusDto } from './dto/update-room-status.dto.js';
import { UpdateRoomDto } from './dto/update-room.dto.js';
import { RoomsService } from './rooms.service.js';

@Controller('rooms')
@UseGuards(JwtAuthGuard, RolesGuard)
export class RoomsController {
  constructor(private readonly roomsService: RoomsService) {}

  @Get('hotel/:hotelId')
  @Roles(UserRole.STAFF, UserRole.ADMIN)
  findAllByHotel(
    @CurrentUser() user: AuthenticatedUser,
    @Param('hotelId', new ParseUUIDPipe({ version: '4' })) hotelId: string,
    @Query() query: QueryRoomsDto,
  ) {
    return this.roomsService.findAllByHotel(user, hotelId, query);
  }

  @Post()
  @Roles(UserRole.STAFF)
  create(@CurrentUser() user: AuthenticatedUser, @Body() dto: CreateRoomDto) {
    return this.roomsService.create(user, dto);
  }

  @Patch(':id/status')
  @Roles(UserRole.STAFF)
  updateStatus(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body() dto: UpdateRoomStatusDto,
  ) {
    return this.roomsService.updateStatus(user, id, dto);
  }

  @Patch(':id')
  @Roles(UserRole.STAFF)
  update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body() dto: UpdateRoomDto,
  ) {
    return this.roomsService.update(user, id, dto);
  }

  @Delete(':id')
  @Roles(UserRole.STAFF)
  softDelete(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
  ) {
    return this.roomsService.softDelete(user, id);
  }

  @Get(':id')
  @Roles(UserRole.STAFF, UserRole.ADMIN)
  findOne(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
  ) {
    return this.roomsService.findOne(user, id);
  }
}