import {
  Transform,
  Type,
} from 'class-transformer';

import {
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  IsUrl,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
} from 'class-validator';

import {
  SettlementDirection,
  SettlementStatus,
} from '../generated/prisma/client.js';

const trim = ({
  value,
}: {
  value: unknown;
}) =>
  typeof value === 'string'
    ? value.trim()
    : value;

export class SettlementQueryDto {
  @IsOptional()
  @IsUUID('4')
  hotelId?: string;

  @IsOptional()
  @IsEnum(SettlementDirection)
  direction?: SettlementDirection;

  @IsOptional()
  @IsEnum(SettlementStatus)
  status?: SettlementStatus;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  page: number = 1;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit: number = 20;
}

export class CreateSettlementDto {
  @IsUUID('4')
  hotelId!: string;

  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  from!: string;

  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  to!: string;

  @IsEnum(SettlementDirection)
  direction!: SettlementDirection;
}

export class SettlementBankDto {
  @Transform(trim)
  @IsString()
  @MinLength(2)
  @MaxLength(100)
  bankName!: string;

  @Transform(trim)
  @IsString()
  @Matches(/^\d{4,40}$/)
  bankAccount!: string;

  @Transform(trim)
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  accountName!: string;
}

export class SettlementTransferDto {
  @Transform(({ value }) =>
    typeof value === 'string'
      ? value.trim().toUpperCase()
      : value,
  )
  @IsString()
  @MinLength(6)
  @MaxLength(150)
  reference!: string;

  @ValidateIf(
    (_, value) => value !== undefined,
  )
  @IsUrl({
    protocols: ['https'],
    require_protocol: true,
  })
  @MaxLength(2000)
  proofUrl?: string;
}

export class SettlementDisputeDto {
  @Transform(trim)
  @IsString()
  @MinLength(5)
  @MaxLength(500)
  reason!: string;
}