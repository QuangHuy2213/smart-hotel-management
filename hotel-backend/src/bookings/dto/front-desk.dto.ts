import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsEmail,
  IsEnum,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
  ValidateIf,
} from 'class-validator';
import {
  BookingOrigin, BookingStatus, PaymentMethod, PaymentPurpose, StayPricingUnit,
} from '../../generated/prisma/client.js';
import { StayGuestDto } from '../booking-documents.service.js';

export class FrontDeskWindowDto {
  @IsUUID('4')
  hotelId!: string;

  @IsDateString({ strict: true })
  @Matches(/T.*(Z|[+-]\d{2}:\d{2})$/)
  from!: string;

  @IsDateString({ strict: true })
  @Matches(/T.*(Z|[+-]\d{2}:\d{2})$/)
  to!: string;
}

export class FrontDeskListDto {
  @IsUUID('4')
  hotelId!: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  search?: string;

  @IsOptional()
  @IsEnum(BookingStatus)
  status?: BookingStatus;

  @IsIn(['ALL', ...Object.values(BookingOrigin)])
  origin: BookingOrigin | 'ALL' = BookingOrigin.FRONT_DESK;

  @IsIn(['ALL', 'ARRIVAL', 'DEPARTURE', 'STAY', 'CREATED'])
  dateMode: 'ALL' | 'ARRIVAL' | 'DEPARTURE' | 'STAY' | 'CREATED' = 'ALL';

  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  @IsDateString({ strict: true })
  from?: string;

  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  @IsDateString({ strict: true })
  to?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100000)
  page: number = 1;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit: number = 20;
}

export class FrontDeskLedgerDto {
  @IsUUID('4')
  hotelId!: string;

  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  @IsDateString({ strict: true })
  from!: string;

  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  @IsDateString({ strict: true })
  to!: string;

  @IsIn(['ALL', 'RECEIPT', 'REFUND'])
  flow: 'ALL' | 'RECEIPT' | 'REFUND' = 'ALL';

  @IsIn(['ALL', 'UNKNOWN', ...Object.values(PaymentMethod)])
  method: PaymentMethod | 'ALL' | 'UNKNOWN' = 'ALL';

  @IsIn(['ALL', ...Object.values(PaymentPurpose)])
  purpose: PaymentPurpose | 'ALL' = 'ALL';

  @IsOptional()
  @IsUUID('4')
  operatorId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  search?: string;
}

export class FrontDeskRoomDto {
  @IsUUID('4')
  roomId!: string;

  @IsInt()
  @Min(1)
  @Max(20)
  adults!: number;

  @IsInt()
  @Min(0)
  @Max(20)
  children!: number;
}

export class FrontDeskQuoteDto {
  @IsUUID('4')
  hotelId!: string;

  @IsDateString({ strict: true })
  @Matches(/T.*(Z|[+-]\d{2}:\d{2})$/)
  arrivalAt!: string;

  @IsDateString({ strict: true })
  @Matches(/T.*(Z|[+-]\d{2}:\d{2})$/)
  departureAt!: string;

  @IsEnum(StayPricingUnit)
  pricingUnit!: StayPricingUnit;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(10)
  @ValidateNested({ each: true })
  @Type(() => FrontDeskRoomDto)
  rooms!: FrontDeskRoomDto[];

  // Chuỗi số tiền: tối đa 2 chữ số lẻ, cùng độ chính xác cột Decimal.
  @IsOptional()
  @Matches(/^\d{1,12}(\.\d{1,2})?$/)
  discountAmount?: string;
}

export class FrontDeskCreateDto extends FrontDeskQuoteDto {
  @IsUUID('4')
  requestId!: string;

  @IsIn(['RESERVE', 'CHECK_IN'])
  action!: 'RESERVE' | 'CHECK_IN';

  @ValidateNested()
  @Type(() => StayGuestDto)
  guest!: StayGuestDto;

  @IsOptional()
  @IsEmail()
  @MaxLength(255)
  guestEmail?: string;

  @IsOptional()
  @IsString()
  @MaxLength(60)
  sourceChannel?: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  notes?: string;

  @IsOptional()
  @IsString()
  @MaxLength(180)
  billingName?: string;

  @IsOptional()
  @Matches(/^[\d-]{0,30}$/)
  billingTaxCode?: string;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  billingAddress?: string;

  @IsOptional()
  @Matches(/^\d{1,12}(\.\d{1,2})?$/)
  depositAmount?: string;

  @IsOptional()
  @IsIn(['CASH', 'BANK_TRANSFER', 'CARD'])
  depositMethod?: 'CASH' | 'BANK_TRANSFER' | 'CARD';
}

export class FrontDeskReceiptDto {
  @IsUUID('4')
  requestId!: string;

  @IsIn(['DEPOSIT', 'BALANCE', 'CHARGES'])
  kind!: 'DEPOSIT' | 'BALANCE' | 'CHARGES';

  @Matches(/^\d{1,12}(\.\d{1,2})?$/)
  amount!: string;

  @IsIn(['CASH', 'BANK_TRANSFER', 'CARD'])
  method!: 'CASH' | 'BANK_TRANSFER' | 'CARD';

  @IsOptional()
  @IsString()
  @MaxLength(500)
  memo?: string;
}

export class FrontDeskGuestQueryDto {
  @IsUUID('4')
  hotelId!: string;

  @IsString()
  @MaxLength(80)
  search!: string;
}

export class FrontDeskExtendDto {
  @IsDateString({ strict: true })
  @Matches(/T.*(Z|[+-]\d{2}:\d{2})$/)
  departureAt!: string;
}

export class FrontDeskEditPreviewDto {
  @IsDateString({ strict: true })
  @Matches(/T.*(Z|[+-]\d{2}:\d{2})$/)
  expectedUpdatedAt!: string;

  @IsIn(['CONTACT', 'RESERVATION'])
  mode!: 'CONTACT' | 'RESERVATION';

  @IsString()
  @MinLength(2)
  @MaxLength(120)
  @Matches(/\S/)
  guestName!: string;

  @IsString()
  @Matches(/^[+\d ().-]{5,20}$/)
  @Matches(/\d/)
  guestPhone!: string;

  @IsString()
  @MaxLength(255)
  @ValidateIf((dto) => dto.guestEmail !== '')
  @IsEmail()
  guestEmail!: string;

  @IsString()
  @MinLength(2)
  @MaxLength(60)
  @Matches(/\S/)
  sourceChannel!: string;

  @IsString()
  @MaxLength(2000)
  notes!: string;

  @IsString()
  @MaxLength(180)
  billingName!: string;

  @IsString()
  @Matches(/^[\d-]{0,30}$/)
  billingTaxCode!: string;

  @IsString()
  @MaxLength(255)
  billingAddress!: string;

  @IsString()
  @MinLength(3)
  @MaxLength(500)
  @Matches(/\S/)
  reason!: string;

  @ValidateIf((dto) => dto.mode === 'RESERVATION')
  @IsDateString({ strict: true })
  @Matches(/T.*(Z|[+-]\d{2}:\d{2})$/)
  arrivalAt?: string;

  @ValidateIf((dto) => dto.mode === 'RESERVATION')
  @IsDateString({ strict: true })
  @Matches(/T.*(Z|[+-]\d{2}:\d{2})$/)
  departureAt?: string;

  @ValidateIf((dto) => dto.mode === 'RESERVATION')
  @Matches(/^\d{1,12}(\.\d{1,2})?$/)
  discountAmount?: string;

  @ValidateIf((dto) => dto.mode === 'RESERVATION')
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(10)
  @ValidateNested({ each: true })
  @Type(() => FrontDeskRoomDto)
  rooms?: FrontDeskRoomDto[];
}

export class FrontDeskEditDto extends FrontDeskEditPreviewDto {
  @IsUUID('4')
  requestId!: string;

  @ValidateIf((dto) => dto.mode === 'RESERVATION')
  @Matches(/^\d{1,13}(\.\d{1,2})?$/)
  expectedTotal?: string;
}

export class FrontDeskCancelDto {
  @IsUUID('4')
  requestId!: string;

  @IsDateString({ strict: true })
  expectedUpdatedAt!: string;

  @IsString()
  @MinLength(3)
  @MaxLength(500)
  reason!: string;

  @IsBoolean()
  refundNow!: boolean;

  @ValidateIf((dto) => dto.refundNow)
  @Matches(/^\d{1,13}(\.\d{1,2})?$/)
  expectedAmount?: string;

  @ValidateIf((dto) => dto.refundNow)
  @IsIn(['CASH', 'BANK_TRANSFER', 'CARD'])
  method?: 'CASH' | 'BANK_TRANSFER' | 'CARD';

  @IsOptional()
  @IsString()
  @MaxLength(150)
  reference?: string;
}

export class FrontDeskRefundDto {
  @IsUUID('4')
  requestId!: string;

  @IsDateString({ strict: true })
  expectedUpdatedAt!: string;

  @Matches(/^\d{1,13}(\.\d{1,2})?$/)
  expectedAmount!: string;

  @IsIn(['CASH', 'BANK_TRANSFER', 'CARD'])
  method!: 'CASH' | 'BANK_TRANSFER' | 'CARD';

  @IsString()
  @MinLength(3)
  @MaxLength(500)
  reason!: string;

  @IsOptional()
  @IsString()
  @MaxLength(150)
  reference?: string;
}

export class FrontDeskTransferQueryDto {
  @IsUUID('4')
  sourceRoomId!: string;
}

export class FrontDeskTransferDto {
  @IsUUID('4')
  requestId!: string;

  @IsUUID('4')
  sourceRoomId!: string;

  @IsUUID('4')
  targetRoomId!: string;

  @IsString()
  @MinLength(3)
  @MaxLength(500)
  reason!: string;

  @IsOptional()
  @IsIn(['KEEP_AGREED_PRICE', 'CHARGE_DIFFERENCE'])
  pricePolicy?: 'KEEP_AGREED_PRICE' | 'CHARGE_DIFFERENCE';

  @IsOptional()
  @Matches(/^\d{1,12}(\.\d{1,2})?$/)
  expectedTargetPrice?: string;

  // Số kỳ còn lại mà nhân viên đã xem trước khi xác nhận.
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(10000)
  expectedUnits?: number;
}

export class HotelChargeRatesDto {
  @ValidateIf((_o, value) => value !== null)
  @Matches(/^\d{1,12}(\.\d{1,2})?$/)
  EARLY_CHECK_IN!: string | null;

  @ValidateIf((_o, value) => value !== null)
  @Matches(/^\d{1,12}(\.\d{1,2})?$/)
  LATE_CHECK_OUT!: string | null;

  @ValidateIf((_o, value) => value !== null)
  @Matches(/^\d{1,12}(\.\d{1,2})?$/)
  EXTRA_ADULT!: string | null;

  @ValidateIf((_o, value) => value !== null)
  @Matches(/^\d{1,12}(\.\d{1,2})?$/)
  EXTRA_CHILD!: string | null;

  @ValidateIf((_o, value) => value !== null)
  @Matches(/^\d{1,12}(\.\d{1,2})?$/)
  EXTRA_BED!: string | null;
}

export class HotelChargePolicyDto {
  @IsInt()
  @Min(0)
  revision!: number;

  @IsInt()
  @Min(0)
  @Max(120)
  graceMinutes!: number;

  @ValidateNested()
  @Type(() => HotelChargeRatesDto)
  rates!: HotelChargeRatesDto;
}

export class BookingChargeDto {
  @IsUUID('4')
  requestId!: string;

  @IsIn(['EARLY_CHECK_IN', 'LATE_CHECK_OUT', 'EXTRA_ADULT',
    'EXTRA_CHILD', 'EXTRA_BED', 'OTHER'])
  kind!: 'EARLY_CHECK_IN' | 'LATE_CHECK_OUT' | 'EXTRA_ADULT'
    | 'EXTRA_CHILD' | 'EXTRA_BED' | 'OTHER';

  @IsInt()
  @Min(1)
  @Max(10000)
  quantity!: number;

  @IsOptional()
  @IsUUID('4')
  roomId?: string;

  @Matches(/^\d{1,12}(\.\d{1,2})?$/)
  unitPrice!: string;

  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(180)
  name?: string;

  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(30)
  unit?: string;

  @IsString()
  @MinLength(3)
  @MaxLength(500)
  reason!: string;
}

export class VoidBookingChargeDto {
  @IsString()
  @MinLength(3)
  @MaxLength(500)
  reason!: string;
}