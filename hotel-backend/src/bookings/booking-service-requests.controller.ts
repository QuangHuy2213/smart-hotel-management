import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import { Roles } from '../auth/decorators/roles.decorator.js';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { RolesGuard } from '../auth/guards/roles.guard.js';
import type { AuthenticatedUser } from '../auth/interfaces/auth-user.interface.js';
import { UserRole } from '../generated/prisma/client.js';
import { BookingServiceRequestsService } from './booking-service-requests.service.js';
import {
  CreateServiceRequestDto,
  ServiceRequestDecisionDto,
  ServiceRequestQueryDto,
} from './dto/customer-experience.dto.js';

@Controller('booking-service-requests')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.CUSTOMER, UserRole.STAFF, UserRole.ADMIN)
export class BookingServiceRequestsController {
  constructor(private readonly service: BookingServiceRequestsService) {}
  @Get() list(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ServiceRequestQueryDto,
  ) {
    return this.service.list(user, query);
  }
  @Get('catalog/:id')
  @Roles(UserRole.CUSTOMER)
  catalog(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
  ) {
    return this.service.catalog(user, id);
  }
  @Post()
  @Roles(UserRole.CUSTOMER)
  create(@CurrentUser() user: AuthenticatedUser, @Body() dto: CreateServiceRequestDto) {
    return this.service.create(user, dto);
  }
  @Patch(':id/state')
  @Roles(UserRole.CUSTOMER, UserRole.STAFF)
  update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body() dto: ServiceRequestDecisionDto,
  ) {
    return this.service.decide(user, id, dto);
  }
}