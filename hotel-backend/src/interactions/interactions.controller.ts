import {
  Body,
  Controller,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import { OptionalJwtAuthGuard } from '../auth/guards/optional-jwt-auth.guard.js';
import { AuthenticatedUser } from '../auth/interfaces/auth-user.interface.js';
import { CreateInteractionDto } from './dto/create-interaction.dto.js';
import { InteractionsService } from './interactions.service.js';

type RequestWithOptionalUser = Request & {
  user?: AuthenticatedUser | null;
};

@Controller('interactions')
export class InteractionsController {
  constructor(
    private readonly interactionsService:
      InteractionsService,
  ) {}

  @Post()
  @UseGuards(OptionalJwtAuthGuard)
  create(
    @Req() request: RequestWithOptionalUser,
    @Body() dto: CreateInteractionDto,
  ) {
    return this.interactionsService.create(
      request.user?.id ?? null,
      dto,
    );
  }
}