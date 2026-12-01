import { Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsOptional,
  Max,
  Min,
} from 'class-validator';

export class QueryReviewsDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page: number = 1;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  limit: number = 10;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(5)
  rating?: number;

  @IsOptional()
  @IsIn(
    [
      'newest',
      'oldest',
      'highest',
      'lowest',
    ],
    {
      message:
        'sort phải là newest, oldest, highest hoặc lowest',
    },
  )
  sort:
    | 'newest'
    | 'oldest'
    | 'highest'
    | 'lowest' = 'newest';
}