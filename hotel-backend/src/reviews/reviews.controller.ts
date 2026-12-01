import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';

import {
  CurrentUser,
} from '../auth/decorators/current-user.decorator.js';

import {
  Roles,
} from '../auth/decorators/roles.decorator.js';

import {
  JwtAuthGuard,
} from '../auth/guards/jwt-auth.guard.js';

import {
  RolesGuard,
} from '../auth/guards/roles.guard.js';

import {
  AuthenticatedUser,
} from '../auth/interfaces/auth-user.interface.js';

import {
  UserRole,
} from '../generated/prisma/client.js';

import {
  CreateReviewDto,
} from './dto/create-review.dto.js';

import {
  QueryAdminReviewsDto,
} from './dto/query-admin-reviews.dto.js';

import {
  QueryReviewsDto,
} from './dto/query-reviews.dto.js';

import {
  UpdateReviewDto,
} from './dto/update-review.dto.js';

import {
  ReviewsService,
} from './reviews.service.js';

@Controller('reviews')
export class ReviewsController {
  constructor(
    private readonly reviewsService: ReviewsService,
  ) {}

  /* =========================================
     PUBLIC: REVIEWS BY HOTEL
     ========================================= */

  @Get('hotel/:hotelId')
  findByHotel(
    @Param(
      'hotelId',
      new ParseUUIDPipe({ version: '4' }),
    )
    hotelId: string,

    @Query()
    query: QueryReviewsDto,
  ) {
    return this.reviewsService.findByHotel(
      hotelId,
      query,
    );
  }

  /* =========================================
     ADMIN: ALL REVIEWS
     ========================================= */

  @Get('admin')
  @UseGuards(
    JwtAuthGuard,
    RolesGuard,
  )
  @Roles(UserRole.ADMIN)
  findForAdmin(
    @Query()
    query: QueryAdminReviewsDto,
  ) {
    return this.reviewsService.findForAdmin(
      query,
    );
  }

  /* =========================================
     CUSTOMER: CREATE REVIEW
     ========================================= */

  @Post()
  @UseGuards(
    JwtAuthGuard,
    RolesGuard,
  )
  @Roles(UserRole.CUSTOMER)
  create(
    @CurrentUser()
    user: AuthenticatedUser,

    @Body()
    dto: CreateReviewDto,
  ) {
    return this.reviewsService.create(
      user.id,
      dto,
    );
  }

  /* =========================================
     CUSTOMER: MY REVIEWS
     ========================================= */

  @Get('me')
  @UseGuards(
    JwtAuthGuard,
    RolesGuard,
  )
  @Roles(UserRole.CUSTOMER)
  findMyReviews(
    @CurrentUser()
    user: AuthenticatedUser,

    @Query()
    query: QueryReviewsDto,
  ) {
    return this.reviewsService.findMyReviews(
      user.id,
      query,
    );
  }

  /* =========================================
     CUSTOMER: UPDATE REVIEW
     ========================================= */

  @Patch(':id')
  @UseGuards(
    JwtAuthGuard,
    RolesGuard,
  )
  @Roles(UserRole.CUSTOMER)
  update(
    @CurrentUser()
    user: AuthenticatedUser,

    @Param(
      'id',
      new ParseUUIDPipe({ version: '4' }),
    )
    id: string,

    @Body()
    dto: UpdateReviewDto,
  ) {
    return this.reviewsService.update(
      user.id,
      id,
      dto,
    );
  }

  /* =========================================
     CUSTOMER: DELETE REVIEW
     ========================================= */

  @Delete(':id')
  @UseGuards(
    JwtAuthGuard,
    RolesGuard,
  )
  @Roles(UserRole.CUSTOMER)
  remove(
    @CurrentUser()
    user: AuthenticatedUser,

    @Param(
      'id',
      new ParseUUIDPipe({ version: '4' }),
    )
    id: string,
  ) {
    return this.reviewsService.remove(
      user.id,
      id,
    );
  }

  /* =========================================
     ADMIN: HIDE REVIEW
     ========================================= */

  @Patch(':id/hide')
  @UseGuards(
    JwtAuthGuard,
    RolesGuard,
  )
  @Roles(UserRole.ADMIN)
  hide(
    @Param(
      'id',
      new ParseUUIDPipe({ version: '4' }),
    )
    id: string,
  ) {
    return this.reviewsService.hide(id);
  }

  /* =========================================
     ADMIN: PUBLISH REVIEW
     ========================================= */

  @Patch(':id/publish')
  @UseGuards(
    JwtAuthGuard,
    RolesGuard,
  )
  @Roles(UserRole.ADMIN)
  publish(
    @Param(
      'id',
      new ParseUUIDPipe({ version: '4' }),
    )
    id: string,
  ) {
    return this.reviewsService.publish(id);
  }

  /* =========================================
     PUBLIC: REVIEW DETAILS
     ========================================= */

  @Get(':id')
  findOne(
    @Param(
      'id',
      new ParseUUIDPipe({ version: '4' }),
    )
    id: string,
  ) {
    return this.reviewsService.findOne(id);
  }
}