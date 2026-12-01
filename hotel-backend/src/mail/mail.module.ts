import {
  Controller,
  Get,
  Module,
  Param,
  ParseUUIDPipe,
  Patch,
  Query,
  UseGuards,
} from '@nestjs/common';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, Max, Min } from 'class-validator';
import { AuthModule } from '../auth/auth.module.js';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import type { AuthenticatedUser } from '../auth/interfaces/auth-user.interface.js';
import { HotelAccessModule } from '../hotel-access/hotel-access.module.js';
import { MailService } from './mail.service.js';

class MailQueryDto {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(10000) page = 1;
}
@Controller('email-deliveries')
@UseGuards(JwtAuthGuard)
class EmailDeliveriesController {
  constructor(private readonly service: MailService) {}
  @Get() list(@CurrentUser() user: AuthenticatedUser, @Query() query: MailQueryDto) {
    return this.service.list(user, query.page);
  }
  @Get(':id') preview(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
  ) {
    return this.service.preview(user, id);
  }
  @Patch(':id/retry') retry(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
  ) {
    return this.service.retry(user, id);
  }
}
@Module({
  imports: [AuthModule, HotelAccessModule],
  providers: [MailService],
  controllers: [EmailDeliveriesController],
})
export class MailModule {}