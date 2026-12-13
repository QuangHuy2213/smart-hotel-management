import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { AuthModule } from '../auth/auth.module.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { DiscoveryController } from './discovery.controller.js';
import { DestinationsController, AdminDestinationsController, DestinationsService } from './destinations.js';
import { DiscoveryService } from './discovery.service.js';

@Module({
  imports: [AuthModule, PrismaModule, ConfigModule],
  controllers: [DiscoveryController, DestinationsController, AdminDestinationsController],
  providers: [DiscoveryService, DestinationsService],
})
export class DiscoveryModule {}