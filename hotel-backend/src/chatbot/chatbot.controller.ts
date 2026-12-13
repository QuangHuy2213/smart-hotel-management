
import {
  Body,
  Controller,
  Post,
  UseGuards,
} from '@nestjs/common';

import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import { Roles } from '../auth/decorators/roles.decorator.js';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { RolesGuard } from '../auth/guards/roles.guard.js';

import type { AuthenticatedUser } from '../auth/interfaces/auth-user.interface.js';

import { UserRole } from '../generated/prisma/client.js';
import { ChatDto } from './chatbot.dto.js';
import { ChatbotService } from './chatbot.service.js';

@Controller('chatbot')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.CUSTOMER)
export class ChatbotController {
  constructor(
    private readonly chatbot: ChatbotService,
  ) {}

  @Post('message')
  message(
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: ChatDto,
  ) {
    return this.chatbot.message(actor, dto);
  }
}
