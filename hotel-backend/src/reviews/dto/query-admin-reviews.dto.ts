import {
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
} from 'class-validator';

import {
  ReviewStatus,
} from '../../generated/prisma/client.js';

import {
  QueryReviewsDto,
} from './query-reviews.dto.js';

export class QueryAdminReviewsDto
  extends QueryReviewsDto {

  /* Lọc theo khách sạn */

  @IsOptional()
  @IsUUID('4')
  hotelId?: string;

  /* Lọc theo trạng thái */

  @IsOptional()
  @IsIn([
    ReviewStatus.PUBLISHED,
    ReviewStatus.HIDDEN,
  ])
  status?: ReviewStatus;

  /* Tìm kiếm */

  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;
}