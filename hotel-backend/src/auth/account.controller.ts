import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsOptional,
  IsString,
  IsUrl,
  Matches,
  MaxLength,
  MinLength,
  ValidateIf,
} from 'class-validator';
import { CurrentUser } from './decorators/current-user.decorator.js';
import { JwtAuthGuard } from './guards/jwt-auth.guard.js';
import type { AuthenticatedUser } from './interfaces/auth-user.interface.js';
import { AccountService } from './account.service.js';

export class UpdateAccountDto {
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  fullName?: string;
  @IsOptional() @Matches(/^$|^\+?[0-9]{9,15}$/) phone?: string | null;
  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/) dateOfBirth?: string | null;
  @IsOptional()
  @IsUrl({ protocols: ['https'], require_protocol: true })
  @MaxLength(1000)
  avatarUrl?: string | null;
  @ValidateIf((_object, value) => value !== undefined)
  @IsBoolean()
  emailNotifications?: boolean;
}
export class ChangePasswordDto {
  @IsString() @MinLength(1) @MaxLength(72) currentPassword!: string;
  @IsString() @MinLength(10) @MaxLength(72) newPassword!: string;
}
export class SavedTravellerDto {
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  fullName!: string;
  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/) dateOfBirth?: string | null;
  @IsOptional() @IsIn(['MALE', 'FEMALE', 'OTHER', 'UNSPECIFIED']) gender?: string | null;
  @IsOptional() @IsString() @MaxLength(80) nationality?: string | null;
  @IsOptional() @Matches(/^$|^\+?[0-9]{9,15}$/) phone?: string | null;
}
@Controller('account')
@UseGuards(JwtAuthGuard)
export class AccountController {
  constructor(private readonly service: AccountService) {}
  @Get() me(@CurrentUser() user: AuthenticatedUser) {
    return this.service.me(user);
  }
  @Patch() update(@CurrentUser() user: AuthenticatedUser, @Body() dto: UpdateAccountDto) {
    return this.service.update(user, dto);
  }
  @Post('password')
  @HttpCode(200)
  password(@CurrentUser() user: AuthenticatedUser, @Body() dto: ChangePasswordDto) {
    return this.service.password(user, dto);
  }
  @Get('travellers') travellers(@CurrentUser() user: AuthenticatedUser) {
    return this.service.travellers(user);
  }
  @Post('travellers') create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: SavedTravellerDto,
  ) {
    return this.service.saveTraveller(user, null, dto);
  }
  @Patch('travellers/:id') edit(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body() dto: SavedTravellerDto,
  ) {
    return this.service.saveTraveller(user, id, dto);
  }
  @Delete('travellers/:id') remove(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
  ) {
    return this.service.removeTraveller(user, id);
  }
}