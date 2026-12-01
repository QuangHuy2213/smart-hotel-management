import { UpdateBookingRepresentativesDto } from './dto/booking-guest.dto.js';
import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Put, Query, UseGuards } from '@nestjs/common';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import { Roles } from '../auth/decorators/roles.decorator.js';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { RolesGuard } from '../auth/guards/roles.guard.js';
import type { AuthenticatedUser } from '../auth/interfaces/auth-user.interface.js';
import { UserRole } from '../generated/prisma/client.js';
import { BookingDocumentsService, BookingGuestProfilesDto, CalendarQueryDto } from './booking-documents.service.js';

@Controller('management/bookings')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.ADMIN, UserRole.STAFF)
export class BookingDocumentsController {
  constructor(private readonly documents: BookingDocumentsService) { }


  @Get(':id/representatives')
  representatives(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
  ) {
    return this.documents.representatives(actor, id);
  }

  @Patch(':id/representatives')
  @Roles(UserRole.STAFF)
  updateRepresentatives(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body() dto: UpdateBookingRepresentativesDto,
  ) {
    return this.documents.updateRepresentatives(actor, id, dto);
  }

  @Get('calendar')
  calendar(@CurrentUser() actor: AuthenticatedUser, @Query() query: CalendarQueryDto) {
    return this.documents.calendar(actor, query);
  }

  @Get(':id/invoice')
  invoice(@CurrentUser() actor: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string) {
    return this.documents.invoice(actor, id);
  }

  @Get(':id/guests')
  guests(@CurrentUser() actor: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string) {
    return this.documents.guests(actor, id);
  }

  @Put(':id/guests')
  @Roles(UserRole.STAFF)
  updateGuests(@CurrentUser() actor: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body() dto: BookingGuestProfilesDto) {
    return this.documents.updateGuests(actor, id, dto);
  }
}

@Controller('bookings')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.CUSTOMER)
export class MyBookingDocumentsController {
  constructor(private readonly documents: BookingDocumentsService) { }


  @Get(':id/representatives')
  representatives(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
  ) {
    return this.documents.representatives(actor, id);
  }

  @Patch(':id/representatives')
  updateRepresentatives(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body() dto: UpdateBookingRepresentativesDto,
  ) {
    return this.documents.updateRepresentatives(actor, id, dto);
  }

  @Get(':id/invoice')
  invoice(@CurrentUser() actor: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string) {
    return this.documents.invoice(actor, id);
  }
}