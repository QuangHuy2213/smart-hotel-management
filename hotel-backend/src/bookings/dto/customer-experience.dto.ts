import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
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
} from 'class-validator';
import { CancellationState, ServiceRequestState } from '../../generated/prisma/client.js';

export class ExperienceQueryDto {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page = 1;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(50) limit = 12;
  @IsOptional() @IsUUID('4') bookingId?: string;
  @IsOptional() @IsUUID('4') hotelId?: string;
}
export class CancellationQueryDto extends ExperienceQueryDto {
  @IsOptional() @IsEnum(CancellationState) state?: CancellationState;
}
export class ServiceRequestQueryDto extends ExperienceQueryDto {
  @IsOptional() @IsEnum(ServiceRequestState) state?: ServiceRequestState;
  @IsOptional() @IsIn(['ACTIVE', 'HISTORY']) view?: 'ACTIVE' | 'HISTORY';
}
export class CancellationRequestDto {
  @IsUUID('4') requestId!: string;
  @IsUUID('4') bookingId!: string;
  @IsString() @MinLength(64) @MaxLength(64) quoteHash!: string;
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @MinLength(5)
  @MaxLength(1000)
  reason!: string;
}
export class CancellationDecisionDto {
  @IsIn(['APPROVE', 'REJECT']) action!: 'APPROVE' | 'REJECT';
  @IsInt() @Min(0) expectedRevision!: number;
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @MinLength(5)
  @MaxLength(1000)
  reason!: string;
  @IsOptional() @Matches(/^\d{1,12}(\.\d{1,2})?$/) approvedAmount?: string;
}
export class ExperienceRevisionDto {
  @IsInt() @Min(0) expectedRevision!: number;
}
export class RefundRecordDto extends ExperienceRevisionDto {
  @IsIn(['SUCCESS', 'FAILED']) outcome!: 'SUCCESS' | 'FAILED';
  @IsIn(['CASH', 'BANK_TRANSFER', 'VNPAY']) channel!: 'CASH' | 'BANK_TRANSFER' | 'VNPAY';
  @Matches(/^[A-Za-z0-9._:/-]{6,150}$/) reference!: string;
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @MinLength(5)
  @MaxLength(1000)
  reason!: string;
}
export class CancellationPolicyDto {
  @IsInt() @Min(0) expectedVersion!: number;
  @IsBoolean() enabled!: boolean;
  @IsInt() @Min(0) @Max(8760) freeBeforeHours!: number;
  @IsInt() @Min(0) @Max(8760) partialBeforeHours!: number;
  @IsInt() @Min(0) @Max(100) partialRefundPercent!: number;
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @MinLength(5)
  @MaxLength(1000)
  description!: string;
}
export class CreateServiceRequestDto {
  @IsUUID('4') requestId!: string;
  @IsUUID('4') bookingId!: string;
  @IsUUID('4') productId!: string;
  @IsInt() @Min(1) @Max(100) quantity!: number;
  @Matches(/^\d{1,12}(\.\d{1,2})?$/) expectedUnitPrice!: string;
  @IsOptional() @IsString() @MaxLength(1000) note?: string;
}
export class ServiceRequestDecisionDto extends ExperienceRevisionDto {
  @IsEnum(ServiceRequestState) state!: ServiceRequestState;
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @MinLength(5)
  @MaxLength(1000)
  reason!: string;
}