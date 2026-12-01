import { Controller, Get, Query, UseGuards } from '@nestjs/common';

import { CurrentUser } from '../auth/decorators/current-user.decorator.js';

import { Roles } from '../auth/decorators/roles.decorator.js';

import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';

import { RolesGuard } from '../auth/guards/roles.guard.js';

import type { AuthenticatedUser } from '../auth/interfaces/auth-user.interface.js';

import { UserRole } from '../generated/prisma/client.js';

import { BusinessReportQueryDto, FinanceQueryDto } from './dto/finance-query.dto.js';

import { FinanceService } from './finance.service.js';

@Controller('management/finance')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.ADMIN, UserRole.STAFF)
export class FinanceController {
  constructor(private readonly finance: FinanceService) {}

  @Get('business')
  business(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: BusinessReportQueryDto,
  ) {
    return this.finance.business(user, query);
  }

  @Get()
  report(@CurrentUser() user: AuthenticatedUser, @Query() query: FinanceQueryDto) {
    return this.finance.report(user, query);
  }
}