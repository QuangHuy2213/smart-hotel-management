import {
  IsEnum,
  IsUUID,
} from 'class-validator';

import {
  PaymentMethod,
} from '../../generated/prisma/client.js';

export class ConfirmBookingDto {
  @IsUUID('4')
  holdToken!: string;

  @IsEnum(PaymentMethod, {
    message:
      'Phương thức thanh toán không hợp lệ',
  })
  paymentMethod!: PaymentMethod;
}