import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module.js";
import { HotelAccessModule } from "../hotel-access/hotel-access.module.js";
import { PrismaModule } from "../prisma/prisma.module.js";
import { RoomOperationsController } from "./room-operations.controller.js";
import { RoomOperationsService } from "./room-operations.service.js";

@Module({
  imports: [PrismaModule, AuthModule, HotelAccessModule],
  controllers: [RoomOperationsController],
  providers: [RoomOperationsService],
})
export class RoomOperationsModule {}