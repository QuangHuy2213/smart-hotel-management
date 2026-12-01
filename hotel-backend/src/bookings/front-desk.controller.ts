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
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import { Roles } from '../auth/decorators/roles.decorator.js';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { RolesGuard } from '../auth/guards/roles.guard.js';
import type { AuthenticatedUser } from '../auth/interfaces/auth-user.interface.js';
import { UserRole } from '../generated/prisma/client.js';
import {
  BookingChargeDto,
  HotelChargePolicyDto,
  VoidBookingChargeDto,
  FrontDeskCreateDto,
  FrontDeskCancelDto,
  FrontDeskEditDto,
  FrontDeskEditPreviewDto,
  FrontDeskRefundDto,
  FrontDeskGuestQueryDto,
  FrontDeskListDto,
  FrontDeskLedgerDto,
  FrontDeskExtendDto,
  FrontDeskQuoteDto,
  FrontDeskReceiptDto,
  FrontDeskTransferDto,
  FrontDeskTransferQueryDto,
  FrontDeskWindowDto,
} from './dto/front-desk.dto.js';
import { FrontDeskService } from './front-desk.service.js';

@Controller('management/front-desk')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.STAFF)
export class FrontDeskController {
  constructor(private readonly frontDesk: FrontDeskService) {}

  @Get('cashbook')
  cashbook(
    @CurrentUser() actor: AuthenticatedUser,
    @Query() query: FrontDeskLedgerDto,
  ) {
    return this.frontDesk.cashbook(actor, query);
  }

  @Get('hotels/:id/charge-policy')
  chargePolicy(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
  ) {
    return this.frontDesk.chargePolicy(actor, id);
  }

  @Patch('hotels/:id/charge-policy')
  updateChargePolicy(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body() dto: HotelChargePolicyDto,
  ) {
    return this.frontDesk.updateChargePolicy(actor, id, dto);
  }

  @Get('bookings/:id/charge-options')
  chargeOptions(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
  ) {
    return this.frontDesk.chargeOptions(actor, id);
  }

  @Post('bookings/:id/charges')
  addCharge(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body() dto: BookingChargeDto,
  ) {
    return this.frontDesk.addCharge(actor, id, dto);
  }

  @Patch('bookings/:id/charges/:chargeId/void')
  voidCharge(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Param('chargeId', new ParseUUIDPipe({ version: '4' })) chargeId: string,
    @Body() dto: VoidBookingChargeDto,
  ) {
    return this.frontDesk.voidCharge(actor, id, chargeId, dto.reason);
  }

  @Get('rooms')
  rooms(
    @CurrentUser() actor: AuthenticatedUser,
    @Query() query: FrontDeskWindowDto,
  ) {
    return this.frontDesk.rooms(actor, query);
  }

  @Get('guests')
  guests(
    @CurrentUser() actor: AuthenticatedUser,
    @Query() query: FrontDeskGuestQueryDto,
  ) {
    return this.frontDesk.guests(actor, query);
  }

  @Post('quote')
  quote(
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: FrontDeskQuoteDto,
  ) {
    return this.frontDesk.quote(actor, dto);
  }

  @Post('bookings')
  create(
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: FrontDeskCreateDto,
  ) {
    return this.frontDesk.create(actor, dto);
  }

  @Get('bookings')
  list(
    @CurrentUser() actor: AuthenticatedUser,
    @Query() query: FrontDeskListDto,
  ) {
    return this.frontDesk.list(actor, query);
  }

  @Get('bookings/:id')
  detail(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
  ) {
    return this.frontDesk.detail(actor, id);
  }

  @Post('bookings/:id/receipts')
  receipt(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body() dto: FrontDeskReceiptDto,
  ) {
    return this.frontDesk.receipt(actor, id, dto);
  }

  @Post('bookings/:id/edit-preview')
  editPreview(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body() dto: FrontDeskEditPreviewDto,
  ) {
    return this.frontDesk.editPreview(actor, id, dto);
  }

  @Patch('bookings/:id/reservation')
  edit(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body() dto: FrontDeskEditDto,
  ) {
    return this.frontDesk.edit(actor, id, dto);
  }

  @Post('bookings/:id/cancel')
  cancel(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body() dto: FrontDeskCancelDto,
  ) {
    return this.frontDesk.cancel(actor, id, dto);
  }

  @Post('bookings/:id/refunds')
  refund(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body() dto: FrontDeskRefundDto,
  ) {
    return this.frontDesk.refund(actor, id, dto);
  }

  @Get('bookings/:id/transfer-options')
  transferOptions(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Query() query: FrontDeskTransferQueryDto,
  ) {
    return this.frontDesk.transferOptions(actor, id, query.sourceRoomId);
  }

  @Post('bookings/:id/room-transfers')
  transfer(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body() dto: FrontDeskTransferDto,
  ) {
    return this.frontDesk.transfer(actor, id, dto);
  }

  @Patch('bookings/:id/extend')
  extend(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body() dto: FrontDeskExtendDto,
  ) {
    return this.frontDesk.extend(actor, id, dto.departureAt);
  }

  @Patch('bookings/:id/check-in')
  checkIn(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
  ) {
    return this.frontDesk.checkIn(actor, id);
  }

  @Patch('bookings/:id/check-out')
  checkOut(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
  ) {
    return this.frontDesk.checkOut(actor, id);
  }
}