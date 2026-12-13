import { BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, Header, Injectable, NotFoundException, Param, ParseUUIDPipe, Patch, Post, UseGuards } from '@nestjs/common';
import { Transform } from 'class-transformer';
import { IsBoolean, IsIn, IsInt, IsOptional, IsString, Matches, Max, MaxLength, Min, MinLength } from 'class-validator';
import { randomUUID } from 'node:crypto';
import { Prisma, UserRole, UserStatus } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { RolesGuard } from '../auth/guards/roles.guard.js';
import { Roles } from '../auth/decorators/roles.decorator.js';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import type { AuthenticatedUser } from '../auth/interfaces/auth-user.interface.js';

export const DESTINATION_CATEGORIES = ['BEACH','MOUNTAIN','CITY','HERITAGE','RESORT','OTHER'] as const;
export const DESTINATION_STATUSES = ['ACTIVE','HIDDEN','ARCHIVED'] as const;
const trim = ({value}: {value: unknown}) => typeof value === 'string' ? value.trim() : value;
export class DestinationDto {
  @Transform(trim) @IsString() @MinLength(2) @MaxLength(180) name!: string;
  @Transform(trim) @IsString() @MaxLength(180) @Matches(/^[a-z0-9]+(?:-[a-z0-9]+)*$/) slug!: string;
  @IsString() @Matches(/^[A-Za-z0-9_-]{1,20}$/) provinceCode!: string;
  @IsOptional() @IsString() @Matches(/^[A-Za-z0-9_-]{1,20}$/) districtCode?: string | null;
  @IsIn(DESTINATION_CATEGORIES) category!: typeof DESTINATION_CATEGORIES[number];
  @IsOptional() @Transform(trim) @IsString() @MaxLength(2048) imageUrl?: string | null;
  @Transform(trim) @IsString() @MaxLength(240) summary!: string;
  @Transform(trim) @IsString() @MaxLength(5000) description!: string;
  @IsIn(DESTINATION_STATUSES) status!: typeof DESTINATION_STATUSES[number];
  @IsBoolean() featured!: boolean;
  @IsInt() @Min(0) @Max(9999) sortOrder!: number;
}
export class UpdateDestinationDto extends DestinationDto {
  @IsInt() @Min(0) @Max(2147483646) expectedRevision!: number;
}
export function destinationImageUrl(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    if (url.protocol === 'https:' && !url.username && !url.password && url.hostname && url.href.length <= 2048) return url.href;
  } catch { /* invalid */ }
  throw new BadRequestException('Ảnh phải là URL HTTPS hợp lệ, không chứa thông tin đăng nhập.');
}
type Row = {
  id: string; slug: string; name: string; provinceCode: string; districtCode: string | null;
  provinceName: string; districtName: string | null; category: DestinationDto['category'];
  imageUrl: string | null; summary: string; description: string; status: DestinationDto['status'];
  featured: boolean; sortOrder: number; revision: number; updatedAt: Date; hotelCount: number; activeHotelCount: number;
};
// All variable values go through Prisma tagged parameters. No user-provided SQL identifiers.
const columns = Prisma.sql`d.id, d.slug, d.name, d.province_code AS "provinceCode", d.district_code AS "districtCode",
  p.name AS "provinceName", di.name AS "districtName", d.category, d.image_url AS "imageUrl", d.summary, d.description,
  d.status, d.featured, d.sort_order AS "sortOrder", d.revision, d.updated_at AS "updatedAt",
  (SELECT count(*)::int FROM hotels h WHERE h.province_code = d.province_code AND (d.district_code IS NULL OR h.district_code = d.district_code)) AS "hotelCount",
  (SELECT count(*)::int FROM hotels h LEFT JOIN partners pa ON pa.id = h.partner_id WHERE h.province_code = d.province_code AND (d.district_code IS NULL OR h.district_code = d.district_code) AND h.status = 'ACTIVE' AND (h.partner_id IS NULL OR pa.status = 'APPROVED')) AS "activeHotelCount"`;
const joins = Prisma.sql`FROM destinations d JOIN provinces p ON p.code = d.province_code LEFT JOIN districts di ON di.code = d.district_code AND di.province_code = d.province_code`;
function auditRow(row: Row) { const {updatedAt, ...rest} = row; return {...rest, updatedAt: updatedAt.toISOString()}; }

@Injectable()
export class DestinationsService {
  constructor(private readonly prisma: PrismaService) {}
  private async assertAdmin(tx: Prisma.TransactionClient, actor: AuthenticatedUser) {
    if (actor.role !== UserRole.ADMIN || !await tx.user.findFirst({where:{id:actor.id,role:UserRole.ADMIN,status:UserStatus.ACTIVE},select:{id:true}})) {
      throw new ForbiddenException('Chỉ ADMIN đang hoạt động được quản lý điểm đến.');
    }
  }
  async publicList() {
    const rows = await this.prisma.$queryRaw<Row[]>`SELECT ${columns} ${joins} WHERE d.status = 'ACTIVE' ORDER BY d.featured DESC, d.sort_order, d.name, d.id`;
    // Do not expose draft hotel counts, revision or administrative state to public users.
    return {data: rows.map(({id,slug,name,provinceCode,districtCode,provinceName,districtName,category,imageUrl,summary,description,featured,sortOrder,activeHotelCount}) => ({id,slug,name,provinceCode,districtCode,provinceName,districtName,category,imageUrl,summary,description,featured,sortOrder,activeHotelCount}))};
  }
  async adminList(actor: AuthenticatedUser) {
    return this.prisma.$transaction(async tx => {
      await this.assertAdmin(tx,actor);
      const data = await tx.$queryRaw<Row[]>`SELECT ${columns} ${joins} ORDER BY d.status = 'ARCHIVED', d.sort_order, d.name, d.id`;
      return {data};
    });
  }
  private async get(tx: Prisma.TransactionClient,id: string) {
    const [row] = await tx.$queryRaw<Row[]>`SELECT ${columns} ${joins} WHERE d.id = ${id}::uuid`;
    if (!row) throw new NotFoundException('Không tìm thấy điểm đến.');
    return row;
  }
  async save(actor: AuthenticatedUser,dto: DestinationDto,id?: string,revision?: number) {
    const imageUrl = destinationImageUrl(dto.imageUrl);
    const districtCode = dto.districtCode ?? null;
    try {
      return await this.prisma.$transaction(async tx => {
        await this.assertAdmin(tx,actor);
        const before = id ? await this.get(tx,id) : null;
        if (before && before.revision !== revision) throw new ConflictException('Điểm đến đã thay đổi. Hãy tải lại danh sách.');
        if (!await tx.province.findUnique({where:{code:dto.provinceCode},select:{code:true}})) throw new BadRequestException('Tỉnh/thành không tồn tại.');
        if (districtCode && !await tx.district.findFirst({where:{code:districtCode,provinceCode:dto.provinceCode},select:{code:true}})) throw new BadRequestException('Quận/huyện không thuộc tỉnh/thành đã chọn.');
        const key = id ?? randomUUID();
        if (id) {
          const count = await tx.$executeRaw`UPDATE destinations SET slug=${dto.slug}, name=${dto.name}, province_code=${dto.provinceCode}, district_code=${districtCode}, category=${dto.category}, image_url=${imageUrl}, summary=${dto.summary}, description=${dto.description}, status=${dto.status}, featured=${dto.featured}, sort_order=${dto.sortOrder}, revision=revision+1, updated_at=now() WHERE id=${id}::uuid AND revision=${revision}`;
          if (count !== 1) throw new ConflictException('Điểm đến vừa thay đổi. Hãy tải lại danh sách.');
        } else {
          await tx.$executeRaw`INSERT INTO destinations (id,slug,name,province_code,district_code,category,image_url,summary,description,status,featured,sort_order) VALUES (${key}::uuid,${dto.slug},${dto.name},${dto.provinceCode},${districtCode},${dto.category},${imageUrl},${dto.summary},${dto.description},${dto.status},${dto.featured},${dto.sortOrder})`;
        }
        const after = await this.get(tx,key);
        await tx.auditLog.create({data:{actorId:actor.id,action:id?'DESTINATION_UPDATED':'DESTINATION_CREATED',entityType:'Destination',entityId:key,beforeData:before?auditRow(before):Prisma.JsonNull,afterData:auditRow(after)}});
        return {data:after,message:id?'Đã cập nhật điểm đến.':'Đã thêm điểm đến.'};
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && (error.code === 'P2002' || (error.code === 'P2010' && (String(error.meta?.code) === '23505' || String(error.meta?.message).includes('destinations_slug_key'))))) throw new ConflictException('Slug đã được sử dụng. Hãy chọn slug khác.');
      throw error;
    }
  }
}
@Controller('destinations')
export class DestinationsController {
  constructor(private readonly destinations: DestinationsService) {}
  @Get() @Header('Cache-Control','no-store')
  list() { return this.destinations.publicList(); }
}
@Controller('management/destinations')
@UseGuards(JwtAuthGuard,RolesGuard) @Roles(UserRole.ADMIN)
export class AdminDestinationsController {
  constructor(private readonly destinations: DestinationsService) {}
  @Get() @Header('Cache-Control','no-store')
  list(@CurrentUser() actor: AuthenticatedUser) { return this.destinations.adminList(actor); }
  @Post()
  create(@CurrentUser() actor: AuthenticatedUser,@Body() dto: DestinationDto) { return this.destinations.save(actor,dto); }
  @Patch(':id')
  update(@CurrentUser() actor: AuthenticatedUser,@Param('id',new ParseUUIDPipe({version:'4'})) id: string,@Body() dto: UpdateDestinationDto) { return this.destinations.save(actor,dto,id,dto.expectedRevision); }
}
