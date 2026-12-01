import { Module } from '@nestjs/common';

import {
  AuthModule,
} from '../auth/auth.module.js';

import {
  HotelAccessModule,
} from '../hotel-access/hotel-access.module.js';

import {
  PrismaModule,
} from '../prisma/prisma.module.js';

import {
  CommissionService,
} from './commission.service.js';

import {
  FinanceController,
} from './finance.controller.js';

import {
  FinanceService,
} from './finance.service.js';

@Module({
  imports: [
    PrismaModule,
    AuthModule,
    HotelAccessModule,
  ],

  controllers: [
    FinanceController,
  ],

  providers: [
    CommissionService,
    FinanceService,
  ],

  exports: [
    CommissionService,
  ],
})
export class FinanceModule {}