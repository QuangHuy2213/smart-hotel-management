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
import { AuthenticatedUser } from '../auth/interfaces/auth-user.interface.js';
import { UserRole } from '../generated/prisma/client.js';
import { BookingProductsService } from './booking-products.service.js';
import { BookingsService } from './bookings.service.js';
import { CancelBookingDto } from './dto/cancel-booking.dto.js';
import { ConfirmBookingDto } from './dto/confirm-booking.dto.js';
import { CreateBookingHoldDto } from './dto/create-booking-hold.dto.js';
import { QueryMyBookingsDto } from './dto/query-my-bookings.dto.js';

@Controller('bookings')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.CUSTOMER)
export class BookingsController {
  constructor(
    private readonly bookingsService: BookingsService,
    private readonly bookingProductsService: BookingProductsService,
  ) {}

  @Post('hold')
  createHold(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateBookingHoldDto,
  ) {
    return this.bookingsService.createHold(
      user.id,
      dto,
    );
  }

  @Post('confirm')
  confirmBooking(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: ConfirmBookingDto,
  ) {
    return this.bookingsService.confirmBooking(
      user.id,
      dto,
    );
  }

  @Get('me')
  findMyBookings(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: QueryMyBookingsDto,
  ) {
    return this.bookingsService.findMyBookings(
      user.id,
      query,
    );
  }

  @Get('hold/:token')
  getHold(
    @CurrentUser() user: AuthenticatedUser,
    @Param(
      'token',
      new ParseUUIDPipe({ version: '4' }),
    )
    token: string,
  ) {
    return this.bookingsService.getHold(
      user.id,
      token,
    );
  }

  @Delete('hold/:token')
  cancelHold(
    @CurrentUser() user: AuthenticatedUser,
    @Param(
      'token',
      new ParseUUIDPipe({ version: '4' }),
    )
    token: string,
  ) {
    return this.bookingsService.cancelHold(
      user.id,
      token,
    );
  }

  @Patch(':id/cancel')
  cancelBooking(
    @CurrentUser() user: AuthenticatedUser,
    @Param(
      'id',
      new ParseUUIDPipe({ version: '4' }),
    )
    id: string,
    @Body() dto: CancelBookingDto,
  ) {
    return this.bookingsService.cancelBooking(
      user.id,
      id,
      dto,
    );
  }

  @Get(':id/products')
  findMyProducts(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
  ) {
    return this.bookingProductsService.findMine(user, id);
  }

  @Get(':id')
  findMyBooking(
    @CurrentUser() user: AuthenticatedUser,
    @Param(
      'id',
      new ParseUUIDPipe({ version: '4' }),
    )
    id: string,
  ) {
    return this.bookingsService.findMyBooking(
      user.id,
      id,
    );
  }
}