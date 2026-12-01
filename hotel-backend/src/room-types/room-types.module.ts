import { RateCalendarService } from './rate-calendar.service.js';
import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { HotelAccessModule } from '../hotel-access/hotel-access.module.js';
import { RoomTypesController } from './room-types.controller.js';
import { RoomTypesService } from './room-types.service.js';

@Module({
  imports: [PrismaModule, AuthModule, HotelAccessModule],
  controllers: [RoomTypesController],
  providers: [RoomTypesService, RateCalendarService],
  exports: [RoomTypesService],
})
export class RoomTypesModule {}