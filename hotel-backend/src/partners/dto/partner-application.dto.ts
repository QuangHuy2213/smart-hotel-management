import { Transform } from 'class-transformer';
import {
  IsEmail, IsOptional, IsString, IsUrl, MaxLength, MinLength,
} from 'class-validator';

const trim = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? value.trim() : value;
const optionalTrim = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? value.trim() || undefined : value;

export class PartnerApplicationDto {
  @Transform(trim)
  @IsString()
  @MinLength(2)
  @MaxLength(180)
  name!: string;

  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toLowerCase() : value)
  @IsEmail()
  @MaxLength(255)
  email!: string;

  @Transform(trim)
  @IsString()
  @MinLength(7)
  @MaxLength(20)
  phone!: string;

  @Transform(optionalTrim)
  @IsOptional()
  @IsString()
  @MaxLength(255)
  legalName?: string;

  @Transform(optionalTrim)
  @IsOptional()
  @IsString()
  @MaxLength(30)
  taxCode?: string;

  @Transform(optionalTrim)
  @IsOptional()
  @IsString()
  @MaxLength(255)
  address?: string;

  @Transform(optionalTrim)
  @IsOptional()
  @IsString()
  @MaxLength(120)
  representativeName?: string;

  @Transform(optionalTrim)
  @IsOptional()
  @IsString()
  @MaxLength(20)
  representativePhone?: string;

  @Transform(optionalTrim)
  @IsOptional()
  @IsUrl({ protocols: ['http', 'https'], require_protocol: true })
  @MaxLength(2000)
  businessLicenseUrl?: string;

  @Transform(optionalTrim)
  @IsOptional()
  @IsUrl({ protocols: ['http', 'https'], require_protocol: true })
  @MaxLength(2000)
  logoUrl?: string;

  @Transform(optionalTrim)
  @IsOptional()
  @IsUrl({ protocols: ['http', 'https'], require_protocol: true })
  @MaxLength(2000)
  websiteUrl?: string;
}