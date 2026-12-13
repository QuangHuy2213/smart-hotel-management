import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { LocationsController } from './locations.controller.js';
import { LocationsService } from './locations.service.js';
import { AdminLocationsController, AdminLocationsService } from './admin-locations.js';

@Module({
  imports: [PrismaModule, AuthModule],
  controllers: [LocationsController, AdminLocationsController],
  providers: [LocationsService, AdminLocationsService],
})
export class LocationsModule {}
