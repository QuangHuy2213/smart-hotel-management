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
import { BookingCancellationsService } from './booking-cancellations.service.js';
import {
  CancellationDecisionDto,
  CancellationPolicyDto,
  CancellationQueryDto,
  CancellationRequestDto,
  ExperienceRevisionDto,
  RefundRecordDto,
} from './dto/customer-experience.dto.js';

@Controller('booking-cancellations')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.CUSTOMER, UserRole.STAFF, UserRole.ADMIN)
export class BookingCancellationsController {
  constructor(private readonly service: BookingCancellationsService) {}
  @Get() list(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: CancellationQueryDto,
  ) {
    return this.service.list(user, query);
  }
  @Get('quote/:id')
  @Roles(UserRole.CUSTOMER)
  quote(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
  ) {
    return this.service.quote(user, id);
  }
  @Post()
  @Roles(UserRole.CUSTOMER)
  create(@CurrentUser() user: AuthenticatedUser, @Body() dto: CancellationRequestDto) {
    return this.service.request(user, dto);
  }
  @Patch(':id/decision')
  @Roles(UserRole.STAFF)
  decide(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body() dto: CancellationDecisionDto,
  ) {
    return this.service.decide(user, id, dto);
  }
  @Patch(':id/withdraw')
  @Roles(UserRole.CUSTOMER)
  withdraw(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body() dto: ExperienceRevisionDto,
  ) {
    return this.service.withdraw(user, id, dto.expectedRevision);
  }
  @Post('refunds/:id/vnpay')
  @Roles(UserRole.ADMIN)
  vnpay(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body() dto: ExperienceRevisionDto,
  ) {
    return this.service.sendVnpay(user, id, dto.expectedRevision);
  }
  @Patch('refunds/:id/record')
  @Roles(UserRole.ADMIN, UserRole.STAFF)
  record(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body() dto: RefundRecordDto,
  ) {
    return this.service.recordRefund(user, id, dto);
  }
}

@Controller('hotels')
export class HotelCancellationPolicyController {
  constructor(private readonly service: BookingCancellationsService) {}
  @Get(':id/cancellation-policy')
  publicPolicy(@Param('id', new ParseUUIDPipe({ version: '4' })) id: string) {
    return this.service.publicPolicy(id);
  }
  @Get('management/:id/cancellation-policy')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN, UserRole.STAFF)
  policy(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
  ) {
    return this.service.policy(user, id);
  }
  @Patch(':id/cancellation-policy')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.STAFF)
  update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body() dto: CancellationPolicyDto,
  ) {
    return this.service.updatePolicy(user, id, dto);
  }
}