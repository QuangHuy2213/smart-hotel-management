import { Body, Controller, HttpCode, Post, Req, UseGuards } from '@nestjs/common';
import { IsEmail, IsString, Length, MaxLength, MinLength } from 'class-validator';
import type { Request } from 'express';
import { CurrentUser } from './decorators/current-user.decorator.js';
import { JwtAuthGuard } from './guards/jwt-auth.guard.js';
import type { AuthenticatedUser } from './interfaces/auth-user.interface.js';
import { SecurityService } from './security.service.js';
class EmailDto {
  @IsEmail() @MaxLength(255) email!: string;
}
class TokenDto {
  @IsString() @Length(43, 43) token!: string;
}
class ResetPasswordDto extends TokenDto {
  @IsString() @MinLength(10) @MaxLength(72) newPassword!: string;
}
@Controller('auth/security')
export class SecurityController {
  constructor(private readonly security: SecurityService) {}
  @Post('forgot-password')
  @HttpCode(200)
  forgot(@Body() dto: EmailDto, @Req() req: Request) {
    return this.security.requestReset(
      dto.email,
      req.ip ?? req.socket.remoteAddress ?? 'unknown',
    );
  }
  @Post('reset-password')
  @HttpCode(200)
  reset(@Body() dto: ResetPasswordDto, @Req() req: Request) {
    return this.security.finish(
      'RESET_PASSWORD',
      dto.token,
      dto.newPassword,
      req.ip ?? req.socket.remoteAddress ?? 'unknown',
    );
  }
  @Post('verify-email')
  @HttpCode(200)
  verify(@Body() dto: TokenDto, @Req() req: Request) {
    return this.security.finish(
      'VERIFY_EMAIL',
      dto.token,
      undefined,
      req.ip ?? req.socket.remoteAddress ?? 'unknown',
    );
  }
  @Post('resend-verification')
  @HttpCode(200)
  @UseGuards(JwtAuthGuard)
  resend(@CurrentUser() user: AuthenticatedUser) {
    return this.security.requestVerification(user);
  }
}