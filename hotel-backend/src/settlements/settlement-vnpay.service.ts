import {
  BadRequestException,
  Injectable,
} from '@nestjs/common';

import { ConfigService } from '@nestjs/config';

import {
  createHmac,
  timingSafeEqual,
} from 'node:crypto';

import { Prisma } from '../generated/prisma/client.js';

export type VnpayQuery = Record<
  string,
  string | string[] | undefined
>;

@Injectable()
export class SettlementVnpayService {
  constructor(
    private readonly config: ConfigService,
  ) {}

  merchant() {
    for (const key of [
      'VNPAY_TMN_CODE',
      'VNPAY_HASH_SECRET',
      'VNPAY_PAYMENT_URL',
      'VNPAY_SETTLEMENT_RETURN_URL',
    ]) {
      this.config.getOrThrow<string>(key);
    }

    return this.config.getOrThrow<string>(
      'VNPAY_TMN_CODE',
    );
  }

  parse(query: VnpayQuery) {
    const result: Record<string, string> = {};

    for (const [key, value] of Object.entries(query)) {
      if (!key.startsWith('vnp_')) continue;

      if (typeof value !== 'string') {
        throw new BadRequestException(
          'Tham số VNPay không hợp lệ',
        );
      }

      result[key] = value;
    }

    return result;
  }

  private encode(
    params: Record<string, string>,
  ) {
    const encode = (value: string) =>
      encodeURIComponent(value).replace(/%20/g, '+');

    return Object.keys(params)
      .sort()
      .map(
        (key) =>
          `${encode(key)}=${encode(params[key])}`,
      )
      .join('&');
  }

  private hash(value: string) {
    return createHmac(
      'sha512',
      this.config.getOrThrow<string>(
        'VNPAY_HASH_SECRET',
      ),
    )
      .update(value, 'utf8')
      .digest('hex');
  }

  verify(params: Record<string, string>) {
    const {
      vnp_SecureHash: received,
      vnp_SecureHashType,
      ...rest
    } = params;

    if (
      !received ||
      !/^[a-f0-9]{128}$/i.test(received)
    ) {
      return false;
    }

    const expected = Buffer.from(
      this.hash(this.encode(rest)),
      'hex',
    );

    return timingSafeEqual(
      expected,
      Buffer.from(received, 'hex'),
    );
  }

  private date(date: Date) {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Ho_Chi_Minh',
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    }).formatToParts(date);

    return [
      'year',
      'month',
      'day',
      'hour',
      'minute',
      'second',
    ]
      .map(
        (type) =>
          parts.find(
            (part) => part.type === type,
          )!.value,
      )
      .join('');
  }

  url(
    payment: {
      reference: string;
      amount: Prisma.Decimal;
      merchantCode: string;
      createdAt: Date;
      expiresAt: Date;
    },
    ip: string,
  ) {
    const amount = payment.amount.mul(100);

    if (
      !amount.isInteger() ||
      amount.lte(0) ||
      amount.toFixed(0).length > 12
    ) {
      throw new BadRequestException(
        'Số tiền vượt giới hạn VNPay',
      );
    }

    const params = {
      vnp_Version: '2.1.0',
      vnp_Command: 'pay',
      vnp_TmnCode: payment.merchantCode,
      vnp_Amount: amount.toFixed(0),
      vnp_CurrCode: 'VND',
      vnp_TxnRef: payment.reference,
      vnp_OrderInfo:
        `Thanh toan hoa hong ${payment.reference}`,
      vnp_OrderType: 'other',
      vnp_Locale: 'vn',
      vnp_ReturnUrl:
        this.config.getOrThrow<string>(
          'VNPAY_SETTLEMENT_RETURN_URL',
        ),
      vnp_IpAddr: ip,
      vnp_CreateDate:
        this.date(payment.createdAt),
      vnp_ExpireDate:
        this.date(payment.expiresAt),
    };

    const data = this.encode(params);

    return (
      this.config.getOrThrow<string>(
        'VNPAY_PAYMENT_URL',
      ) +
      `?${data}&vnp_SecureHash=${this.hash(data)}`
    );
  }

  returnResult(query: VnpayQuery) {
    const params = this.parse(query);

    const validSignature = Boolean(
      params.vnp_TxnRef?.startsWith('HS') &&
        params.vnp_TmnCode ===
          this.config.getOrThrow<string>(
            'VNPAY_TMN_CODE',
          ) &&
        this.verify(params),
    );

    return {
      validSignature,
      success:
        validSignature &&
        params.vnp_ResponseCode === '00' &&
        params.vnp_TransactionStatus === '00',
      reference: params.vnp_TxnRef ?? null,
    };
  }
}