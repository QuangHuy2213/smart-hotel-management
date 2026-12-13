import { BadRequestException, Body, ConflictException, Controller, Delete, ForbiddenException, Get, Header, Injectable, NotFoundException, Param, Patch, Post, UseGuards } from '@nestjs/common';
import { Transform } from 'class-transformer';
import { IsString, Matches, MaxLength, MinLength } from 'class-validator';
import { Prisma, UserRole, UserStatus } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { RolesGuard } from '../auth/guards/roles.guard.js';
import { Roles } from '../auth/decorators/roles.decorator.js';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import type { AuthenticatedUser } from '../auth/interfaces/auth-user.interface.js';

const trim = ({value}: {value: unknown}) => typeof value === 'string' ? value.trim() : value;
const codePattern = /^[A-Za-z0-9_-]{1,20}$/;
export class LocationCreateDto {
  @Transform(trim) @IsString() @Matches(codePattern) code!: string;
  @Transform(trim) @IsString() @MinLength(2) @MaxLength(120) name!: string;
}
export class DistrictCreateDto extends LocationCreateDto {
  @Transform(trim) @IsString() @Matches(codePattern) provinceCode!: string;
}
export class LocationDeleteDto {
  @IsString() @MinLength(1) @MaxLength(120) expectedName!: string;
}
export class LocationRenameDto extends LocationDeleteDto {
  @Transform(trim) @IsString() @MinLength(2) @MaxLength(120) name!: string;
}
type Kind = 'province' | 'district';
export type LocalityRow = {code:string;name:string;provinceCode:string|null;provinceName:string|null;hotelCount:number;destinationCount:number;districtCount:number;hasCenter:boolean};
const provinceRows = Prisma.sql`SELECT p.code,p.name,NULL::text AS "provinceCode",NULL::text AS "provinceName", (SELECT count(*)::int FROM hotels h WHERE h.province_code=p.code) AS "hotelCount", (SELECT count(*)::int FROM destinations d WHERE d.province_code=p.code) AS "destinationCount", (SELECT count(*)::int FROM districts di WHERE di.province_code=p.code) AS "districtCount", (p.center_name IS NOT NULL OR p.center_latitude IS NOT NULL OR p.center_longitude IS NOT NULL) AS "hasCenter" FROM provinces p`;
const districtRows = Prisma.sql`SELECT d.code,d.name,d.province_code AS "provinceCode",p.name AS "provinceName", (SELECT count(*)::int FROM hotels h WHERE h.district_code=d.code) AS "hotelCount", (SELECT count(*)::int FROM destinations de WHERE de.district_code=d.code) AS "destinationCount", 0::int AS "districtCount", false AS "hasCenter" FROM districts d JOIN provinces p ON p.code=d.province_code`;
export function deletionReason(row: LocalityRow): string | null {
  const refs = [row.hotelCount ? `${row.hotelCount} khách sạn` : '',row.destinationCount ? `${row.destinationCount} điểm đến (kể cả ẩn/lưu trữ)` : '',row.districtCount ? `${row.districtCount} quận/huyện` : '',row.hasCenter ? 'mốc trung tâm đã cấu hình' : ''].filter(Boolean);
  return refs.length ? `Không thể xóa địa phương vì còn liên kết: ${refs.join(', ')}.` : null;
}
@Injectable()
export class AdminLocationsService {
  constructor(private readonly prisma: PrismaService) {}
  private async assertAdmin(tx:Prisma.TransactionClient,actor:AuthenticatedUser) {
    if(actor.role!==UserRole.ADMIN || !await tx.user.findFirst({where:{id:actor.id,role:UserRole.ADMIN,status:UserStatus.ACTIVE},select:{id:true}})) throw new ForbiddenException('Chỉ ADMIN đang hoạt động được quản lý địa phương.');
  }
  private async get(tx:Prisma.TransactionClient,kind:Kind,code:string) {
    const rows=kind==='province'?await tx.$queryRaw<LocalityRow[]>` ${provinceRows} WHERE p.code=${code}`:await tx.$queryRaw<LocalityRow[]>` ${districtRows} WHERE d.code=${code}`;
    if(!rows[0]) throw new NotFoundException('Không tìm thấy địa phương.');
    return rows[0];
  }
  private async transaction<T>(actor:AuthenticatedUser,fn:(tx:Prisma.TransactionClient)=>Promise<T>):Promise<T> {
    try {return await this.prisma.$transaction(async tx=>{await this.assertAdmin(tx,actor);return fn(tx)}, {isolationLevel:Prisma.TransactionIsolationLevel.Serializable});}
    catch(e){if(e instanceof Prisma.PrismaClientKnownRequestError){if(e.code==='P2002')throw new ConflictException('Mã địa phương đã tồn tại.');if(e.code==='P2003'||e.code==='P2014')throw new ConflictException('Địa phương đang có liên kết dữ liệu hoặc khu vực cha không còn tồn tại.');if(e.code==='P2034')throw new ConflictException('Dữ liệu vừa thay đổi. Vui lòng tải lại và thử lại.');if(e.code==='P2025')throw new NotFoundException('Không tìm thấy địa phương.');}throw e;}
  }
  async list(actor:AuthenticatedUser){return this.transaction(actor,async tx=>({provinces:await tx.$queryRaw<LocalityRow[]>`${provinceRows} ORDER BY p.name,p.code`,districts:await tx.$queryRaw<LocalityRow[]>`${districtRows} ORDER BY p.name,d.name,d.code`}))}
  private async audit(tx:Prisma.TransactionClient,actor:AuthenticatedUser,kind:Kind,action:string,code:string,before:LocalityRow|null,after:LocalityRow|null){await tx.auditLog.create({data:{actorId:actor.id,action:`${kind.toUpperCase()}_${action}`,entityType:kind==='province'?'Province':'District',entityId:code,beforeData:before??Prisma.JsonNull,afterData:after??Prisma.JsonNull}})}
  async create(actor:AuthenticatedUser,kind:Kind,dto:LocationCreateDto|DistrictCreateDto){return this.transaction(actor,async tx=>{
    if(kind==='province'){await tx.province.create({data:{code:dto.code,name:dto.name}})}else{
      const parent=(dto as DistrictCreateDto).provinceCode;
      if(!await tx.province.findUnique({where:{code:parent},select:{code:true}}))throw new BadRequestException('Tỉnh/thành không tồn tại.');
      await tx.district.create({data:{code:dto.code,name:dto.name,provinceCode:parent}});
    }
    const after=await this.get(tx,kind,dto.code);await this.audit(tx,actor,kind,'CREATED',dto.code,null,after);return {data:after,message:'Đã thêm địa phương.'};
  })}
  async rename(actor:AuthenticatedUser,kind:Kind,code:string,dto:LocationRenameDto){return this.transaction(actor,async tx=>{
    const before=await this.get(tx,kind,code);if(before.name!==dto.expectedName)throw new ConflictException('Tên địa phương vừa thay đổi. Hãy tải lại.');
    if(before.name===dto.name)return {data:before,message:'Tên địa phương không thay đổi.'};
    const where={code,name:dto.expectedName};const data={name:dto.name};
    const result=kind==='province'?await tx.province.updateMany({where,data}):await tx.district.updateMany({where,data});
    if(result.count!==1)throw new ConflictException('Địa phương vừa thay đổi. Hãy tải lại.');
    const after=await this.get(tx,kind,code);await this.audit(tx,actor,kind,'UPDATED',code,before,after);return {data:after,message:'Đã cập nhật tên địa phương.'};
  })}
  async remove(actor:AuthenticatedUser,kind:Kind,code:string,dto:LocationDeleteDto){return this.transaction(actor,async tx=>{
    const before=await this.get(tx,kind,code);if(before.name!==dto.expectedName)throw new ConflictException('Địa phương vừa thay đổi. Hãy tải lại.');
    const reason=deletionReason(before);if(reason)throw new ConflictException(reason);
    const where={code,name:dto.expectedName};const result=kind==='province'?await tx.province.deleteMany({where:{...where,centerName:null,centerLatitude:null,centerLongitude:null}}):await tx.district.deleteMany({where});
    if(result.count!==1)throw new ConflictException('Địa phương vừa thay đổi. Hãy tải lại.');
    await this.audit(tx,actor,kind,'DELETED',code,before,null);return {message:'Đã xóa địa phương.'};
  })}
}
@Controller('management/locations')
@UseGuards(JwtAuthGuard,RolesGuard) @Roles(UserRole.ADMIN)
export class AdminLocationsController {
  constructor(private readonly service:AdminLocationsService){}
  @Get() @Header('Cache-Control','no-store') list(@CurrentUser() actor:AuthenticatedUser){return this.service.list(actor)}
  @Post('provinces') createProvince(@CurrentUser() actor:AuthenticatedUser,@Body() dto:LocationCreateDto){return this.service.create(actor,'province',dto)}
  @Post('districts') createDistrict(@CurrentUser() actor:AuthenticatedUser,@Body() dto:DistrictCreateDto){return this.service.create(actor,'district',dto)}
  @Patch('provinces/:code') renameProvince(@CurrentUser() actor:AuthenticatedUser,@Param('code') code:string,@Body() dto:LocationRenameDto){return this.service.rename(actor,'province',code,dto)}
  @Patch('districts/:code') renameDistrict(@CurrentUser() actor:AuthenticatedUser,@Param('code') code:string,@Body() dto:LocationRenameDto){return this.service.rename(actor,'district',code,dto)}
  @Delete('provinces/:code') deleteProvince(@CurrentUser() actor:AuthenticatedUser,@Param('code') code:string,@Body() dto:LocationDeleteDto){return this.service.remove(actor,'province',code,dto)}
  @Delete('districts/:code') deleteDistrict(@CurrentUser() actor:AuthenticatedUser,@Param('code') code:string,@Body() dto:LocationDeleteDto){return this.service.remove(actor,'district',code,dto)}
}
