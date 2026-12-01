import { Module } from '@nestjs/common';

import {
  AuthModule,
} from '../auth/auth.module.js';

import {
  PrismaModule,
} from '../prisma/prisma.module.js';

import {
  HotelAccessModule,
} from '../hotel-access/hotel-access.module.js';

import {
  SettlementsController,
  SettlementCallbackController,
} from './settlements.controller.js';

import {
  SettlementsService,
} from './settlements.service.js';

import {
  SettlementVnpayService,
} from './settlement-vnpay.service.js';

@Module({
  imports: [
    PrismaModule,
    AuthModule,
    HotelAccessModule,
  ],

  controllers: [
    SettlementsController,
    SettlementCallbackController,
  ],

  providers: [
    SettlementsService,
    SettlementVnpayService,
  ],

  exports: [
    SettlementsService,
  ],
})
export class SettlementsModule {}