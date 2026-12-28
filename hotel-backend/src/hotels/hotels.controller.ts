import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseEnumPipe,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { Transform, Type } from 'class-transformer';
import {
  IsOptional, IsUrl, ValidateIf, IsBoolean, IsDefined, IsInt, IsNumber, IsString,
  Max, MaxLength, Min, MinLength,
} from 'class-validator';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import { Roles } from '../auth/decorators/roles.decorator.js';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { RolesGuard } from '../auth/guards/roles.guard.js';
import type { AuthenticatedUser } from '../auth/interfaces/auth-user.interface.js';
import {
  HotelModuleCode,
  UserRole,
} from '../generated/prisma/client.js';
import { AdminQueryHotelsDto } from './dto/admin-query-hotels.dto.js';
import { CreateHotelDto } from './dto/create-hotel.dto.js';
import { QueryHotelsDto } from './dto/query-hotels.dto.js';
import { UpdateHotelDto } from './dto/update-hotel.dto.js';
import { HotelsService } from './hotels.service.js';

// DTO nhỏ dùng ngay trong controller để giảm số file.
export class ToggleHotelModuleDto {
  @IsDefined()
  @IsBoolean()
  isEnabled!: boolean;
}

export class HotelProductsQueryDto {
  @IsOptional()
  @IsString()
  @MaxLength(150)
  search?: string;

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

export class SaveHotelProductDto {
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @MinLength(2)
  @MaxLength(150)
  name!: string;

  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @MinLength(1)
  @MaxLength(30)
  unit!: string;

  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  @Max(1000000000)
  price!: number;

  @IsInt()
  @Min(0)
  @Max(1000000)
  stock!: number;

  @IsDefined()
  @IsBoolean()
  isActive!: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  category?: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  barcode?: string;

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(1000000000)
  costPrice?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(1000000)
  minimumStock?: number;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  description?: string;

  @IsOptional()
  @ValidateIf((_, value) => value !== '')
  @IsUrl({ protocols: ['http', 'https'], require_protocol: true })
  imageUrl?: string;
}

@Controller('hotels')
export class HotelsController {
  constructor(
    private readonly hotelsService: HotelsService,
  ) {}

  @Get()
  findAll(@Query() query: QueryHotelsDto) {
    return this.hotelsService.findAll(query);
  }

  @Get('admin/all')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN)
  findAllForAdmin(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: AdminQueryHotelsDto,
  ) {
    return this.hotelsService.findAllForAdmin(user, query);
  }

  @Get('management/all')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN, UserRole.STAFF)
  findAllForManagement(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: AdminQueryHotelsDto,
  ) {
    return this.hotelsService.findAllForManagement(user, query);
  }

  @Get('management/:id/modules')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN, UserRole.STAFF)
  findHotelModules(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe({ version: '4' }))
    id: string,
  ) {
    return this.hotelsService.findHotelModules(user, id);
  }

  @Patch('management/:id/modules/:code')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.STAFF)
  toggleHotelModule(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe({ version: '4' }))
    id: string,
    @Param('code', new ParseEnumPipe(HotelModuleCode))
    code: HotelModuleCode,
    @Body() dto: ToggleHotelModuleDto,
  ) {
    return this.hotelsService.toggleHotelModule(
      user,
      id,
      code,
      dto.isEnabled,
    );
  }

  @Get('management/:id')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN, UserRole.STAFF)
  findOneForManagement(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe({ version: '4' }))
    id: string,
  ) {
    return this.hotelsService.findOneForManagement(user, id);
  }

  @Post()
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.STAFF)
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateHotelDto,
  ) {
    return this.hotelsService.create(user, dto);
  }

  @Patch(':id')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.STAFF)
  update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe({ version: '4' }))
    id: string,
    @Body() dto: UpdateHotelDto,
  ) {
    return this.hotelsService.update(user, id, dto);
  }

  @Delete(':id')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.STAFF)
  softDelete(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe({ version: '4' }))
    id: string,
  ) {
    return this.hotelsService.softDelete(user, id);
  }

  @Get('management/:id/products')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN, UserRole.STAFF)
  findProducts(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe({ version: '4' }))
    id: string,
    @Query() query: HotelProductsQueryDto,
  ) {
    return this.hotelsService.findProducts(user, id, query);
  }

  @Get('management/:id/products/demo-template')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.STAFF)
  previewDemoProducts(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
  ) {
    return this.hotelsService.demoProducts(user, id, false);
  }

  @Post('management/:id/products/demo-template')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.STAFF)
  createDemoProducts(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
  ) {
    return this.hotelsService.demoProducts(user, id, true);
  }

  @Post('management/:id/products')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.STAFF)
  createProduct(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe({ version: '4' }))
    id: string,
    @Body() dto: SaveHotelProductDto,
  ) {
    return this.hotelsService.saveProduct(user, id, dto);
  }

  @Patch('management/:id/products/:productId')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.STAFF)
  updateProduct(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe({ version: '4' }))
    id: string,
    @Param('productId', new ParseUUIDPipe({ version: '4' }))
    productId: string,
    @Body() dto: SaveHotelProductDto,
  ) {
    return this.hotelsService.saveProduct(
      user, id, dto, productId,
    );
  }

  @Delete('management/:id/products/:productId')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.STAFF)
  deactivateProduct(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe({ version: '4' }))
    id: string,
    @Param('productId', new ParseUUIDPipe({ version: '4' }))
    productId: string,
  ) {
    return this.hotelsService.deactivateProduct(
      user, id, productId,
    );
  }

  @Get(':id/products')
  findPublicProducts(
    @Param('id', new ParseUUIDPipe({ version: '4' }))
    id: string,
    @Query() query: HotelProductsQueryDto,
  ) {
    return this.hotelsService.findPublicProducts(id, query);
  }

  @Get(':identifier')
  findOne(@Param('identifier') identifier: string) {
    return this.hotelsService.findOne(identifier);
  }
}