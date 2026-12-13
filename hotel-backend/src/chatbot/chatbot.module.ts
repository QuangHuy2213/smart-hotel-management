import { Module } from '@nestjs/common';

import { AuthModule } from '../auth/auth.module.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { AvailabilityModule } from '../availability/availability.module.js';
import { BusinessModule } from '../business/business.module.js';

import { ChatbotController } from './chatbot.controller.js';
import { ChatbotService } from './chatbot.service.js';

@Module({
  imports: [
    AuthModule,
    PrismaModule,
    AvailabilityModule,
    BusinessModule,
  ],
  controllers: [ChatbotController],
  providers: [ChatbotService],
})
export class ChatbotModule {}