import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module.js';
import { HotelAccessService } from './hotel-access.service.js';
import { RoomInventoryAccessService } from './room-inventory-access.service.js';

@Module({
  imports: [PrismaModule],
  providers: [HotelAccessService, RoomInventoryAccessService],
  exports: [HotelAccessService, RoomInventoryAccessService],
})
export class HotelAccessModule {}