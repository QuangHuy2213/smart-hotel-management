import {
  BadRequestException,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';

import { ConfigService } from '@nestjs/config';

import {
  createHmac,
  randomUUID,
  timingSafeEqual,
} from 'node:crypto';

import { isIP } from 'node:net';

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

  // QUERYDR uses the same signing protocol as PaymentsService; never treat a
  // browser return or an unsigned/mismatched response as settlement evidence.
  async query(payment: {
    reference: string;
    amount: Prisma.Decimal;
    merchantCode: string;
    createdAt: Date;
  }) {
    const apiUrl = this.config.get<string>('VNPAY_API_URL')?.trim();
    const ip = this.config.get<string>('VNPAY_QUERY_IP')?.trim();
    const merchant = this.config.get<string>('VNPAY_TMN_CODE')?.trim();
    const secret = this.config.get<string>('VNPAY_HASH_SECRET');
    if (!apiUrl || !ip || !isIP(ip) || !merchant || !secret || merchant !== payment.merchantCode) {
      throw new ServiceUnavailableException('Thiếu hoặc sai cấu hình tra cứu VNPay (API_URL, QUERY_IP, TMN_CODE, HASH_SECRET)');
    }
    let endpoint: URL;
    try { endpoint = new URL(apiUrl); }
    catch { throw new ServiceUnavailableException('VNPAY_API_URL không hợp lệ'); }
    if (endpoint.protocol !== 'https:' || endpoint.username || endpoint.password) {
      throw new ServiceUnavailableException('VNPAY_API_URL phải dùng HTTPS');
    }
    const request: Record<string, string> = {
      vnp_RequestId: randomUUID().replaceAll('-', ''),
      vnp_Version: '2.1.0', vnp_Command: 'querydr', vnp_TmnCode: merchant,
      vnp_TxnRef: payment.reference,
      vnp_TransactionDate: this.date(payment.createdAt),
      vnp_CreateDate: this.date(new Date()), vnp_IpAddr: ip,
      vnp_OrderInfo: `Kiem tra thanh toan ${payment.reference}`,
    };
    const requestFields = ['vnp_RequestId','vnp_Version','vnp_Command','vnp_TmnCode','vnp_TxnRef','vnp_TransactionDate','vnp_CreateDate','vnp_IpAddr','vnp_OrderInfo'];
    request.vnp_SecureHash = this.hash(requestFields.map(key => request[key] ?? '').join('|'));
    let responseBody: unknown;
    try {
      const response = await fetch(endpoint, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(request), signal: AbortSignal.timeout(10_000), redirect: 'error',
      });
      if (!response.ok) throw new Error('VNPay HTTP error');
      responseBody = await response.json();
    } catch {
      throw new ServiceUnavailableException('Chưa liên hệ được VNPay. Giao dịch vẫn chờ xác nhận; thử lại sau 60 giây.');
    }
    if (responseBody === null || typeof responseBody !== 'object' || Array.isArray(responseBody)) {
      throw new ServiceUnavailableException('Phản hồi VNPay không hợp lệ');
    }
    const params: Record<string, string> = {};
    for (const [key, value] of Object.entries(responseBody)) {
      if (!key.startsWith('vnp_')) continue;
      if (typeof value === 'string') params[key] = value;
      else if (value === null) params[key] = '';
      else throw new ServiceUnavailableException('Trường dữ liệu VNPay không đúng định dạng');
    }
    const fields = ['vnp_ResponseId','vnp_Command','vnp_ResponseCode','vnp_Message','vnp_TmnCode','vnp_TxnRef','vnp_Amount','vnp_BankCode','vnp_PayDate','vnp_TransactionNo','vnp_TransactionType','vnp_TransactionStatus','vnp_OrderInfo','vnp_PromotionCode','vnp_PromotionAmount'];
    const received = params.vnp_SecureHash;
    const expected = this.hash(fields.map(key => params[key] ?? '').join('|'));
    if (!received || !/^[a-f0-9]{128}$/i.test(received) || !timingSafeEqual(Buffer.from(received,'hex'),Buffer.from(expected,'hex'))) {
      throw new ServiceUnavailableException('Chữ ký tra cứu VNPay không hợp lệ; chưa cập nhật giao dịch');
    }
    if (!/^[A-Za-z0-9]{1,32}$/.test(params.vnp_ResponseId ?? '') || (params.vnp_Command && params.vnp_Command !== 'querydr') || params.vnp_TmnCode !== merchant || params.vnp_TxnRef !== payment.reference) {
      throw new ServiceUnavailableException('Phản hồi VNPay không khớp giao dịch');
    }
    if (params.vnp_ResponseCode !== '00') {
      return { params, outcome: 'PENDING' as const, message: params.vnp_ResponseCode === '91' ? 'VNPay chưa tìm thấy giao dịch. Chưa thanh toán lại.' : 'VNPay chưa trả kết quả cuối cùng. Thử kiểm tra lại sau.' };
    }
    if (params.vnp_TransactionType !== '01' || !/^\d{1,12}$/.test(params.vnp_Amount ?? '') || params.vnp_Amount !== payment.amount.mul(100).toFixed(0)) {
      throw new ServiceUnavailableException('Loại giao dịch hoặc số tiền VNPay không khớp; chưa cập nhật giao dịch');
    }
    if (params.vnp_TransactionStatus === '00') {
      if (!/^\d{1,15}$/.test(params.vnp_TransactionNo ?? '') || /^0+$/.test(params.vnp_TransactionNo)) {
        throw new ServiceUnavailableException('VNPay chưa trả mã giao dịch thành công hợp lệ');
      }
      return { params, outcome: 'SUCCESS' as const, message: 'VNPay xác nhận đã thanh toán.' };
    }
    if (params.vnp_TransactionStatus === '02') {
      return { params, outcome: 'FAILED' as const, message: 'VNPay xác nhận giao dịch thất bại.' };
    }
    return { params, outcome: 'PENDING' as const, message: 'VNPay chưa xác nhận kết quả cuối cùng. Chưa thanh toán lại.' };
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