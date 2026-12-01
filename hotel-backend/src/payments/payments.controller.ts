import { IsUUID } from 'class-validator';
import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import { Roles } from '../auth/decorators/roles.decorator.js';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { RolesGuard } from '../auth/guards/roles.guard.js';
import type { AuthenticatedUser } from '../auth/interfaces/auth-user.interface.js';
import { UserRole } from '../generated/prisma/client.js';
import { CreateVnpayPaymentDto } from './dto/create-vnpay-payment.dto.js';
import { PaymentsService } from './payments.service.js';

type VnpayQuery = Record<
  string,
  string | string[] | undefined
>;

export class CreateProductVnpayDto {
  @IsUUID('4')
  bookingId!: string;
}

@Controller('payments')
export class PaymentsController {
  constructor(
    private readonly paymentsService: PaymentsService,
  ) {}

  @Post('vnpay/create')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.CUSTOMER)
  createVnpayPayment(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateVnpayPaymentDto,
    @Req() request: Request,
  ) {
    return this.paymentsService.createVnpayPayment(
      user.id,
      dto,
      this.getClientIp(request),
    );
  }

  @Post('vnpay/products')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.CUSTOMER)
  createProductVnpay(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateProductVnpayDto,
    @Req() request: Request,
  ) {
    return this.paymentsService.createProductVnpayPayment(
      user, dto.bookingId, this.getClientIp(request),
    );
  }

  @Post(':id/vnpay/reconcile')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.CUSTOMER, UserRole.STAFF, UserRole.ADMIN)
  reconcileVnpayPayment(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe({ version: '4' }))
    id: string,
  ) {
    return this.paymentsService.reconcileVnpayPayment(user, id);
  }

  // VNPay chuyển trình duyệt người dùng về đây.
  // Không cập nhật database tại API này.
  @Get('vnpay/return')
  handleVnpayReturn(
    @Query() query: VnpayQuery,
  ) {
    return this.paymentsService.handleVnpayReturn(query);
  }

  // VNPay server gọi API này.
  // Chữ ký được kiểm tra trước khi cập nhật Payment và Booking.
  @Get('vnpay/ipn')
  handleVnpayIpn(
    @Query() query: VnpayQuery,
  ) {
    return this.paymentsService.handleVnpayIpn(query);
  }

  @Get('vnpay/reference/:reference')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.CUSTOMER)
  findMyPaymentByReference(
    @CurrentUser() user: AuthenticatedUser,
    @Param('reference') reference: string,
  ) {
    return this.paymentsService.findMyPaymentByReference(user.id, reference);
  }

  @Get(':id')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.CUSTOMER)
  findMyPayment(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe({ version: '4' }))
    id: string,
  ) {
    return this.paymentsService.findMyPayment(
      user.id,
      id,
    );
  }

  private getClientIp(request: Request): string {
    const forwarded = request.headers['x-forwarded-for'];

    if (typeof forwarded === 'string') {
      return forwarded.split(',')[0]?.trim() || '127.0.0.1';
    }

    if (Array.isArray(forwarded)) {
      return forwarded[0] || '127.0.0.1';
    }

    return (
      request.ip ||
      request.socket.remoteAddress ||
      '127.0.0.1'
    ).replace('::ffff:', '');
  }
}