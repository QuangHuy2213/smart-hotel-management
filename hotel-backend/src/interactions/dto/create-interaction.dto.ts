
import { Transform } from 'class-transformer';
import {
  IsIn,
  IsObject,
  IsString,
  IsUUID,
  MaxLength,
  MinLength,
  ValidateIf,
} from 'class-validator';

import {
  InteractionType,
} from '../../generated/prisma/client.js';

export class CreateInteractionDto {
  /**
   * Session của trình duyệt hoặc ứng dụng.
   * Loại bỏ khoảng trắng trước khi validation.
   */
  @Transform(
    ({ value }) =>
      typeof value === 'string'
        ? value.trim()
        : value,
  )
  @IsString()
  @MinLength(8, {
    message:
      'sessionId phải có ít nhất 8 ký tự',
  })
  @MaxLength(100, {
    message:
      'sessionId không được vượt quá 100 ký tự',
  })
  sessionId!: string;

  /**
   * Chỉ cho phép client gửi
   * VIEW, CLICK và SEARCH.
   */
  @IsIn(
    [
      InteractionType.VIEW,
      InteractionType.CLICK,
      InteractionType.SEARCH,
    ],
    {
      message:
        'type chỉ được là VIEW, CLICK hoặc SEARCH',
    },
  )
  type!: InteractionType;

  /**
   * Không bắt buộc, nhưng nếu truyền vào
   * thì phải là UUID hợp lệ, không nhận null.
   */
  @ValidateIf(
    (_, value) => value !== undefined,
  )
  @IsUUID('4', {
    message:
      'hotelId phải là UUID hợp lệ',
  })
  hotelId?: string;

  @ValidateIf(
    (_, value) => value !== undefined,
  )
  @IsUUID('4', {
    message:
      'roomTypeId phải là UUID hợp lệ',
  })
  roomTypeId?: string;

  /**
   * Metadata phục vụ phân tích hành vi.
   * Nếu không có dữ liệu, bỏ qua trường này.
   * Không gửi null.
   */
  @ValidateIf(
    (_, value) => value !== undefined,
  )
  @IsObject({
    message:
      'metadata phải là một object',
  })
  metadata?: Record<string, unknown>;
}
