import {
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
} from 'class-validator';

export class CreateVnpayPaymentDto {
  @IsUUID('4')
  holdToken!: string;

  @IsOptional()
  @IsIn(['vn', 'en'])
  locale: 'vn' | 'en' = 'vn';

  @IsOptional()
  @IsString()
  @MaxLength(20)
  @Matches(/^[A-Z0-9]+$/, {
    message: 'bankCode chỉ được chứa chữ in hoa và số',
  })
  bankCode?: string;
}