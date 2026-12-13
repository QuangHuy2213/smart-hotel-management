
import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { HotelAccessModule } from '../hotel-access/hotel-access.module.js';
import { OptionalJwtAuthGuard } from '../auth/guards/optional-jwt-auth.guard.js';
import { RoomInventoryAccessService } from '../hotel-access/room-inventory-access.service.js';

import { ReportsService } from './reports.service.js';
import { RecommendationsService } from './recommendations.service.js';
import { LoyaltyService } from './loyalty.service.js';
import { ManagementService } from './management.service.js';
import { QualityService } from './quality.service.js';

import { MachineLearningDashboardController } from './ml-dashboard.controller.js';

import {
  ReportsController,
  RecommendationsController,
  LoyaltyController,
  UsersController,
  TeamController,
  AuditController,
  QualityController,
} from './business.controller.js';

@Module({
  imports: [
    AuthModule,
    PrismaModule,
    HotelAccessModule,
  ],

  providers: [
    OptionalJwtAuthGuard,
    RoomInventoryAccessService,
    ReportsService,
    RecommendationsService,
    LoyaltyService,
    ManagementService,
    QualityService,
  ],

  controllers: [
    MachineLearningDashboardController,
    ReportsController,
    RecommendationsController,
    LoyaltyController,
    UsersController,
    TeamController,
    AuditController,
    QualityController,
  ],

  exports: [
    RecommendationsService,
  ],
})
export class BusinessModule {}
