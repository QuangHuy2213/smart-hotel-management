import {
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import { Roles } from '../auth/decorators/roles.decorator.js';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { RolesGuard } from '../auth/guards/roles.guard.js';
import { AuthenticatedUser } from '../auth/interfaces/auth-user.interface.js';
import { UserRole } from '../generated/prisma/client.js';
import { QueryFavoritesDto } from './dto/query-favorites.dto.js';
import { FavoritesService } from './favorites.service.js';

@Controller('favorites')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.CUSTOMER)
export class FavoritesController {
  constructor(
    private readonly favoritesService: FavoritesService,
  ) {}

  /*
   * Lấy danh sách khách sạn yêu thích
   * của người dùng đang đăng nhập.
   */
  @Get('me')
  findMyFavorites(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: QueryFavoritesDto,
  ) {
    return this.favoritesService.findMyFavorites(
      user.id,
      query,
    );
  }

  /*
   * Kiểm tra người dùng đã yêu thích
   * khách sạn hay chưa.
   */
  @Get(':hotelId/check')
  check(
    @CurrentUser() user: AuthenticatedUser,
    @Param(
      'hotelId',
      new ParseUUIDPipe({ version: '4' }),
    )
    hotelId: string,
  ) {
    return this.favoritesService.check(
      user.id,
      hotelId,
    );
  }

  /*
   * Thêm khách sạn vào danh sách yêu thích.
   */
  @Post(':hotelId')
  add(
    @CurrentUser() user: AuthenticatedUser,
    @Param(
      'hotelId',
      new ParseUUIDPipe({ version: '4' }),
    )
    hotelId: string,
  ) {
    return this.favoritesService.add(
      user.id,
      hotelId,
    );
  }

  /*
   * Xóa khách sạn khỏi danh sách yêu thích.
   */
  @Delete(':hotelId')
  remove(
    @CurrentUser() user: AuthenticatedUser,
    @Param(
      'hotelId',
      new ParseUUIDPipe({ version: '4' }),
    )
    hotelId: string,
  ) {
    return this.favoritesService.remove(
      user.id,
      hotelId,
    );
  }
}