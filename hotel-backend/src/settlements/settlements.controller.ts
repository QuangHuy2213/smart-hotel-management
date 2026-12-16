import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';

import type { Request } from 'express';

import {
  CurrentUser,
} from '../auth/decorators/current-user.decorator.js';

import {
  Roles,
} from '../auth/decorators/roles.decorator.js';

import {
  JwtAuthGuard,
} from '../auth/guards/jwt-auth.guard.js';

import {
  RolesGuard,
} from '../auth/guards/roles.guard.js';

import type {
  AuthenticatedUser,
} from '../auth/interfaces/auth-user.interface.js';

import {
  UserRole,
} from '../generated/prisma/client.js';

import {
  CreateSettlementDto,
  SettlementBankDto,
  SettlementDisputeDto,
  SettlementQueryDto,
  SettlementTransferDto,
} from './settlement.dto.js';

import {
  SettlementsService,
} from './settlements.service.js';

import {
  SettlementVnpayService,
  type VnpayQuery,
} from './settlement-vnpay.service.js';

const uuid = new ParseUUIDPipe({
  version: '4',
});

@Controller('management/settlements')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.ADMIN, UserRole.STAFF)
export class SettlementsController {
  constructor(
    private readonly service: SettlementsService,
  ) {}

  @Get('available')
  available(
    @CurrentUser() user: AuthenticatedUser,
    @Query() dto: CreateSettlementDto,
  ) {
    return this.service.available(user, dto);
  }

  @Get()
  list(
    @CurrentUser() user: AuthenticatedUser,
    @Query() dto: SettlementQueryDto,
  ) {
    return this.service.list(user, dto);
  }

  @Post()
  @Roles(UserRole.ADMIN)
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateSettlementDto,
  ) {
    return this.service.create(user, dto);
  }

  @Get(':id')
  detail(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', uuid) id: string,
  ) {
    return this.service.detail(user, id);
  }

  @Patch(':id/bank')
  @Roles(UserRole.STAFF)
  bank(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', uuid) id: string,
    @Body() dto: SettlementBankDto,
  ) {
    return this.service.bank(user, id, dto);
  }

  @Post(':id/pay')
  @HttpCode(200)
  @Roles(UserRole.STAFF)
  pay(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', uuid) id: string,
    @Req() request: Request,
  ) {
    let ip =
      request.ip ||
      request.socket.remoteAddress ||
      '127.0.0.1';

    ip = ip.replace('::ffff:', '');

    if (ip === '::1') {
      ip = '127.0.0.1';
    }

    return this.service.pay(user, id, ip);
  }

  @Post(':id/payments/:paymentId/reconcile')
  @HttpCode(200)
  reconcile(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', uuid) id: string,
    @Param('paymentId', uuid) paymentId: string,
  ) {
    return this.service.reconcile(user, id, paymentId);
  }

  @Patch(':id/transfer')
  @Roles(UserRole.ADMIN)
  transfer(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', uuid) id: string,
    @Body() dto: SettlementTransferDto,
  ) {
    return this.service.transfer(user, id, dto);
  }

  @Post(':id/confirm')
  @HttpCode(200)
  @Roles(UserRole.STAFF)
  confirm(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', uuid) id: string,
  ) {
    return this.service.confirm(user, id);
  }

  @Patch(':id/review')
  @Roles(UserRole.ADMIN)
  review(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', uuid) id: string,
    @Body() dto: SettlementDisputeDto,
  ) {
    return this.service.review(
      user,
      id,
      dto.reason,
    );
  }

  @Patch(':id/dispute')
  dispute(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', uuid) id: string,
    @Body() dto: SettlementDisputeDto,
  ) {
    return this.service.dispute(
      user,
      id,
      dto.reason,
    );
  }
}

@Controller('settlements/vnpay')
export class SettlementCallbackController {
  constructor(
    private readonly gateway: SettlementVnpayService,
    private readonly service: SettlementsService,
  ) {}

  @Get('return')
  result(@Query() query: VnpayQuery) {
    return this.gateway.returnResult(query);
  }

  @Get('ipn')
  ipn(@Query() query: VnpayQuery) {
    return this.service.handleIpn(query);
  }
}