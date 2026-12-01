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
import { IsInt, IsUUID, Max, Min } from 'class-validator';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import { Roles } from '../auth/decorators/roles.decorator.js';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { RolesGuard } from '../auth/guards/roles.guard.js';
import type { AuthenticatedUser } from '../auth/interfaces/auth-user.interface.js';
import { UserRole } from '../generated/prisma/client.js';
import { BookingProductsService } from './booking-products.service.js';
import { BookingManagementService } from './booking-management.service.js';
import { ManagementQueryBookingsDto } from './dto/management-query-bookings.dto.js';

export class RecordBookingProductDto {
  @IsUUID('4')
  productId!: string;

  @IsInt()
  @Min(1)
  @Max(1000)
  quantity!: number;

  @IsUUID('4')
  requestId!: string;
}

export class CollectProductCashDto {
  @IsUUID('4')
  requestId!: string;
}

@Controller('management/bookings')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.ADMIN, UserRole.STAFF)
export class BookingManagementController {
  constructor(
    private readonly bookingManagementService: BookingManagementService,
    private readonly bookingProductsService: BookingProductsService,
  ) {}

  @Get()
  findAll(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ManagementQueryBookingsDto,
  ) {
    return this.bookingManagementService.findAll(
      user,
      query,
    );
  }

  @Patch(':id/payment/cash/complete')
  @Roles(UserRole.STAFF)
  completeCashPayment(
    @CurrentUser() user: AuthenticatedUser,
    @Param(
      'id',
      new ParseUUIDPipe({ version: '4' }),
    )
    id: string,
  ) {
    return this.bookingManagementService.completeCashPayment(
      user,
      id,
    );
  }

  @Patch(':id/check-in')
  @Roles(UserRole.STAFF)
  checkIn(
    @CurrentUser() user: AuthenticatedUser,
    @Param(
      'id',
      new ParseUUIDPipe({ version: '4' }),
    )
    id: string,
  ) {
    return this.bookingManagementService.checkIn(
      user,
      id,
    );
  }

  @Patch(':id/check-out')
  @Roles(UserRole.STAFF)
  checkOut(
    @CurrentUser() user: AuthenticatedUser,
    @Param(
      'id',
      new ParseUUIDPipe({ version: '4' }),
    )
    id: string,
  ) {
    return this.bookingManagementService.checkOut(
      user,
      id,
    );
  }

  @Post(':id/products/payment/cash/complete')
  @Roles(UserRole.STAFF)
  collectProductCash(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body() dto: CollectProductCashDto,
  ) {
    return this.bookingProductsService.collectCash(user, id, dto.requestId);
  }

  @Get(':id/products')
  findProducts(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
  ) {
    return this.bookingProductsService.findAll(user, id);
  }

  @Post(':id/products')
  @Roles(UserRole.STAFF)
  recordProduct(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body() dto: RecordBookingProductDto,
  ) {
    return this.bookingProductsService.record(user, id, dto);
  }

  @Patch(':id/products/:usageId/void')
  @Roles(UserRole.STAFF)
  voidProduct(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Param('usageId', new ParseUUIDPipe({ version: '4' })) usageId: string,
  ) {
    return this.bookingProductsService.voidUsage(user, id, usageId);
  }

  @Get(':id')
  findOne(
    @CurrentUser() user: AuthenticatedUser,
    @Param(
      'id',
      new ParseUUIDPipe({ version: '4' }),
    )
    id: string,
  ) {
    return this.bookingManagementService.findOne(
      user,
      id,
    );
  }
}