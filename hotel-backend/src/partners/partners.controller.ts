import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import { Roles } from '../auth/decorators/roles.decorator.js';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { RolesGuard } from '../auth/guards/roles.guard.js';
import type { AuthenticatedUser } from '../auth/interfaces/auth-user.interface.js';
import { UserRole } from '../generated/prisma/client.js';
import { PartnerApplicationDto } from './dto/partner-application.dto.js';
import { ApprovePartnerDto, ChangePartnerCommissionDto, PartnerReasonDto } from './dto/partner-decision.dto.js';
import { QueryPartnersDto } from './dto/query-partners.dto.js';
import { PartnersService } from './partners.service.js';

@Controller('partners')
@UseGuards(JwtAuthGuard, RolesGuard)
export class PartnersController {
  constructor(private readonly partners: PartnersService) {}

  @Post('applications')
  @Roles(UserRole.CUSTOMER, UserRole.STAFF)
  apply(@CurrentUser() user: AuthenticatedUser, @Body() dto: PartnerApplicationDto) {
    return this.partners.apply(user, dto);
  }

  @Get('me')
  @Roles(UserRole.CUSTOMER, UserRole.STAFF)
  mine(@CurrentUser() user: AuthenticatedUser) {
    return this.partners.findMine(user);
  }

  @Get('admin')
  @Roles(UserRole.ADMIN)
  list(@CurrentUser() user: AuthenticatedUser, @Query() query: QueryPartnersDto) {
    return this.partners.findAll(user, query);
  }

  @Get('admin/:id')
  @Roles(UserRole.ADMIN)
  adminDetail(@CurrentUser() user: AuthenticatedUser, @Param('id', new ParseUUIDPipe({ version: '4' })) id: string) {
    return this.partners.findOneForAdmin(user, id);
  }

  @Patch('admin/:id/approve')
  @Roles(UserRole.ADMIN)
  approve(@CurrentUser() user: AuthenticatedUser, @Param('id', new ParseUUIDPipe({ version: '4' })) id: string, @Body() dto: ApprovePartnerDto) {
    return this.partners.approve(user, id, dto);
  }

  @Patch('admin/:id/reject')
  @Roles(UserRole.ADMIN)
  reject(@CurrentUser() user: AuthenticatedUser, @Param('id', new ParseUUIDPipe({ version: '4' })) id: string, @Body() dto: PartnerReasonDto) {
    return this.partners.reject(user, id, dto);
  }

  @Patch('admin/:id/suspend')
  @Roles(UserRole.ADMIN)
  suspend(@CurrentUser() user: AuthenticatedUser, @Param('id', new ParseUUIDPipe({ version: '4' })) id: string, @Body() dto: PartnerReasonDto) {
    return this.partners.suspend(user, id, dto);
  }

  @Patch('admin/:id/reactivate')
  @Roles(UserRole.ADMIN)
  reactivate(@CurrentUser() user: AuthenticatedUser, @Param('id', new ParseUUIDPipe({ version: '4' })) id: string) {
    return this.partners.reactivate(user, id);
  }

  @Patch('admin/:id/commission-rate')
  @Roles(UserRole.ADMIN)
  commission(@CurrentUser() user: AuthenticatedUser, @Param('id', new ParseUUIDPipe({ version: '4' })) id: string, @Body() dto: ChangePartnerCommissionDto) {
    return this.partners.changeCommission(user, id, dto);
  }

  @Patch(':id/application')
  @Roles(UserRole.CUSTOMER, UserRole.STAFF)
  resubmit(@CurrentUser() user: AuthenticatedUser, @Param('id', new ParseUUIDPipe({ version: '4' })) id: string, @Body() dto: PartnerApplicationDto) {
    return this.partners.resubmit(user, id, dto);
  }

  @Get(':id')
  @Roles(UserRole.CUSTOMER, UserRole.STAFF)
  detail(@CurrentUser() user: AuthenticatedUser, @Param('id', new ParseUUIDPipe({ version: '4' })) id: string) {
    return this.partners.findOneForMember(user, id);
  }
}