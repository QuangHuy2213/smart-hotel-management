import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import { Type, Transform } from 'class-transformer';
import {
  IsBoolean,
  IsEmail,
  IsEnum,
  IsIn,
  IsInt,
  IsISO8601,
  IsNumber,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
} from 'class-validator';
import type { Response } from 'express';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import { Roles } from '../auth/decorators/roles.decorator.js';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { OptionalJwtAuthGuard } from '../auth/guards/optional-jwt-auth.guard.js';
import { RolesGuard } from '../auth/guards/roles.guard.js';
import type { AuthenticatedUser } from '../auth/interfaces/auth-user.interface.js';
import { UserRole, UserStatus } from '../generated/prisma/client.js';
import { ReportsService } from './reports.service.js';
import { RecommendationsService } from './recommendations.service.js';
import { LoyaltyService } from './loyalty.service.js';
import { ManagementService } from './management.service.js';
import { QualityService } from './quality.service.js';
const uuid = new ParseUUIDPipe({ version: '4' });
const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;
const optional = (_object: unknown, value: unknown) => value !== undefined;
const today = () => new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 10);
class PageDto {
  @Type(() => Number) @IsInt() @Min(1) @Max(100000) page = 1;
}
class RangeDto {
  @Matches(/^\d{4}-\d{2}-\d{2}$/) from = new Date(
    Date.now() + 7 * 3600000 - 29 * 86400000,
  )
    .toISOString()
    .slice(0, 10);
  @Matches(/^\d{4}-\d{2}-\d{2}$/) to = today();
  @ValidateIf(optional) @IsUUID('4') hotelId?: string;
}
class RecommendQueryDto {
  @Type(() => Number) @IsInt() @Min(1) @Max(20) limit = 9;
  @ValidateIf(optional) @IsString() @MinLength(1) @MaxLength(20) provinceCode?: string;
  @ValidateIf(optional)
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(1000000000)
  minPrice?: number;
  @ValidateIf(optional)
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(1000000000)
  maxPrice?: number;
}
class PreferenceDto {
  @IsBoolean() enabled!: boolean;
}
class RedeemDto {
  @IsUUID('4') requestId!: string;
  @IsUUID('4') hotelId!: string;
  @IsInt() @Min(100) @Max(1000) points!: number;
}
class LoyaltyPolicyDto {
  @IsBoolean() enabled!: boolean;
  @IsInt() @Min(1) @Max(30) maxDiscountPercent!: number;
}
class UserQueryDto extends PageDto {
  @ValidateIf(optional) @Transform(trim) @IsString() @MaxLength(120) search?: string;
  @ValidateIf(optional) @IsEnum(UserRole) role?: UserRole;
  @ValidateIf(optional) @IsEnum(UserStatus) status?: UserStatus;
}
class StatusDto {
  @IsEnum(UserStatus) status!: UserStatus;
  @Transform(trim) @IsString() @MinLength(10) @MaxLength(500) reason!: string;
}
class HotelQueryDto {
  @IsUUID('4') hotelId!: string;
}
class InviteDto extends HotelQueryDto {
  @IsEmail() @MaxLength(255) email!: string;
  @Transform(trim) @IsString() @MinLength(2) @MaxLength(100) position!: string;
}
class InvitationDecisionDto {
  @IsIn(['ACCEPT', 'REJECT', 'REVOKE']) action!: 'ACCEPT' | 'REJECT' | 'REVOKE';
}
class RevokeDto extends HotelQueryDto {
  @IsUUID('4') userId!: string;
  @Transform(trim) @IsString() @MinLength(10) @MaxLength(500) reason!: string;
}
class AuditQueryDto extends RangeDto {
  @Type(() => Number) @IsInt() @Min(1) @Max(100000) page = 1;
  @ValidateIf(optional) @Transform(trim) @IsString() @MaxLength(80) action?: string;
  @ValidateIf(optional) @IsUUID('4') actorId?: string;
}
class QualityQueryDto extends RangeDto {
  @Type(() => Number) @IsInt() @Min(1) @Max(100000) page = 1;
  @ValidateIf(optional) @IsIn(['true', 'false']) unanswered?: string;
  @ValidateIf(optional) @Type(() => Number) @IsInt() @Min(1) @Max(5) rating?: number;
}
class ReplyDto {
  @Transform(trim) @IsString() @MinLength(5) @MaxLength(3000) content!: string;
  @IsInt() @Min(0) expectedRevision!: number;
  @IsISO8601({ strict: true }) expectedUpdatedAt!: string;
}
@Controller('reports')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.ADMIN, UserRole.STAFF)
export class ReportsController {
  constructor(private readonly service: ReportsService) {}
  @Get() overview(@CurrentUser() actor: AuthenticatedUser, @Query() query: RangeDto) {
    return this.service.overview(actor, query);
  }
  @Get('excel') async excel(
    @CurrentUser() actor: AuthenticatedUser,
    @Query() query: RangeDto,
    @Res() res: Response,
  ) {
    const file = await this.service.excel(actor, query);
    res.type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="Smart-Hotel-${query.from}-${query.to}.xlsx"`,
    );
    res.send(file);
  }
}
@Controller('recommendations')
export class RecommendationsController {
  constructor(private readonly service: RecommendationsService) {}
  @Get()
  @UseGuards(OptionalJwtAuthGuard)
  list(
    @CurrentUser() actor: AuthenticatedUser | null,
    @Query() query: RecommendQueryDto,
  ) {
    return this.service.list(actor, query);
  }
  @Get('preferences')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.CUSTOMER)
  preferences(@CurrentUser() actor: AuthenticatedUser) {
    return this.service.preferences(actor);
  }
  @Patch('preferences')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.CUSTOMER)
  savePreferences(@CurrentUser() actor: AuthenticatedUser, @Body() dto: PreferenceDto) {
    return this.service.preferences(actor, dto.enabled);
  }
}
@Controller('loyalty')
@UseGuards(JwtAuthGuard, RolesGuard)
export class LoyaltyController {
  constructor(private readonly service: LoyaltyService) {}
  @Get('me')
  @Roles(UserRole.CUSTOMER)
  wallet(@CurrentUser() actor: AuthenticatedUser, @Query() query: PageDto) {
    return this.service.wallet(actor, query.page);
  }
  @Get('hotels')
  @Roles(UserRole.CUSTOMER, UserRole.ADMIN, UserRole.STAFF)
  hotels() {
    return this.service.hotels();
  }
  @Post('redeem')
  @Roles(UserRole.CUSTOMER)
  redeem(@CurrentUser() actor: AuthenticatedUser, @Body() dto: RedeemDto) {
    return this.service.redeem(actor, dto);
  }
  @Patch('redemptions/:id/cancel')
  @Roles(UserRole.CUSTOMER)
  cancel(@CurrentUser() actor: AuthenticatedUser, @Param('id', uuid) id: string) {
    return this.service.cancel(actor, id);
  }
  @Get('hotels/:id/policy')
  @Roles(UserRole.ADMIN, UserRole.STAFF)
  policy(@CurrentUser() actor: AuthenticatedUser, @Param('id', uuid) id: string) {
    return this.service.policy(actor, id);
  }
  @Patch('hotels/:id/policy')
  @Roles(UserRole.STAFF)
  savePolicy(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', uuid) id: string,
    @Body() dto: LoyaltyPolicyDto,
  ) {
    return this.service.policy(actor, id, dto);
  }
}
@Controller('management/users')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.ADMIN)
export class UsersController {
  constructor(private readonly service: ManagementService) {}
  @Get() list(@CurrentUser() actor: AuthenticatedUser, @Query() query: UserQueryDto) {
    return this.service.users(actor, query);
  }
  @Patch(':id/status') update(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', uuid) id: string,
    @Body() dto: StatusDto,
  ) {
    return this.service.userStatus(actor, id, dto.status, dto.reason);
  }
}
@Controller('team')
@UseGuards(JwtAuthGuard, RolesGuard)
export class TeamController {
  constructor(private readonly service: ManagementService) {}
  @Get()
  @Roles(UserRole.ADMIN, UserRole.STAFF)
  list(@CurrentUser() actor: AuthenticatedUser, @Query() query: HotelQueryDto) {
    return this.service.team(actor, query.hotelId);
  }
  @Get('invitations/mine')
  @Roles(UserRole.CUSTOMER, UserRole.STAFF)
  mine(@CurrentUser() actor: AuthenticatedUser) {
    return this.service.invitations(actor);
  }
  @Post('invitations')
  @Roles(UserRole.STAFF)
  invite(@CurrentUser() actor: AuthenticatedUser, @Body() dto: InviteDto) {
    return this.service.invite(actor, dto);
  }
  @Patch('invitations/:id')
  @Roles(UserRole.CUSTOMER, UserRole.STAFF)
  decide(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', uuid) id: string,
    @Body() dto: InvitationDecisionDto,
  ) {
    return this.service.decideInvitation(actor, id, dto.action);
  }
  @Patch('assignments/revoke')
  @Roles(UserRole.STAFF)
  revoke(@CurrentUser() actor: AuthenticatedUser, @Body() dto: RevokeDto) {
    return this.service.revokeAssignment(actor, dto.hotelId, dto.userId, dto.reason);
  }
  @Patch('memberships/revoke')
  @Roles(UserRole.STAFF)
  revokeMember(@CurrentUser() actor: AuthenticatedUser, @Body() dto: RevokeDto) {
    return this.service.revokeMember(actor, dto.hotelId, dto.userId, dto.reason);
  }
}
@Controller('management/audits')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.ADMIN, UserRole.STAFF)
export class AuditController {
  constructor(private readonly service: ManagementService) {}
  @Get() list(@CurrentUser() actor: AuthenticatedUser, @Query() query: AuditQueryDto) {
    return this.service.audits(actor, query);
  }
}
@Controller('management/quality')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.ADMIN, UserRole.STAFF)
export class QualityController {
  constructor(private readonly service: QualityService) {}
  @Get() list(@CurrentUser() actor: AuthenticatedUser, @Query() query: QualityQueryDto) {
    return this.service.list(actor, query);
  }
  @Patch(':id/reply')
  @Roles(UserRole.STAFF)
  reply(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', uuid) id: string,
    @Body() dto: ReplyDto,
  ) {
    return this.service.reply(actor, id, dto);
  }
}