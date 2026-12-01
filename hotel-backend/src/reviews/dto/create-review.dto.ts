import { Type } from 'class-transformer';
import {
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

export class CreateReviewDto {
  @IsUUID('4', {
    message: 'bookingId phải là UUID hợp lệ',
  })
  bookingId!: string;

  @Type(() => Number)
  @IsInt({
    message: 'rating phải là số nguyên',
  })
  @Min(1, {
    message: 'rating tối thiểu là 1',
  })
  @Max(5, {
    message: 'rating tối đa là 5',
  })
  rating!: number;

  @IsOptional()
  @IsString()
  @MinLength(2, {
    message: 'Tiêu đề phải có ít nhất 2 ký tự',
  })
  @MaxLength(160, {
    message: 'Tiêu đề không được vượt quá 160 ký tự',
  })
  title?: string;

  @IsString()
  @MinLength(10, {
    message: 'Nội dung đánh giá phải có ít nhất 10 ký tự',
  })
  @MaxLength(3000, {
    message: 'Nội dung đánh giá không được vượt quá 3000 ký tự',
  })
  content!: string;
}