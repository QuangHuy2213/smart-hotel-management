import {
  Body, Controller, Get, Header, Param, ParseUUIDPipe, Post, UseGuards,
} from '@nestjs/common';
import { IsString, MaxLength, MinLength } from 'class-validator';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import { Roles } from '../auth/decorators/roles.decorator.js';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { RolesGuard } from '../auth/guards/roles.guard.js';
import type { AuthenticatedUser } from '../auth/interfaces/auth-user.interface.js';
import { UserRole } from '../generated/prisma/client.js';
import { BookingQrService } from './booking-qr.service.js';

export class BookingLookupDto {
  @IsString() @MinLength(4) @MaxLength(2048)
  value!: string;
}

@Controller()
@UseGuards(JwtAuthGuard, RolesGuard)
export class BookingQrController {
  constructor(private readonly qr: BookingQrService) {}

  @Get('bookings/:id/qr')
  @Header('Cache-Control', 'no-store')
  @Roles(UserRole.CUSTOMER)
  issue(@CurrentUser() actor: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string) {
    return this.qr.issue(actor, id);
  }

  @Post('management/front-desk/lookup')
  @Roles(UserRole.STAFF)
  lookup(@CurrentUser() actor: AuthenticatedUser, @Body() dto: BookingLookupDto) {
    return this.qr.lookup(actor, dto.value);
  }
}