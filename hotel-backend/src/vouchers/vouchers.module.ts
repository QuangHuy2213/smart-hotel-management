import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { HotelAccessModule } from '../hotel-access/hotel-access.module.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { PublicVouchersController, VouchersController } from './vouchers.controller.js';
import { VouchersService } from './vouchers.service.js';
@Module({
  imports: [AuthModule, HotelAccessModule, PrismaModule],
  controllers: [VouchersController, PublicVouchersController],
  providers: [VouchersService],
})
export class VouchersModule {}