import 'reflect-metadata';
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {ValidationPipe,UnauthorizedException} from '@nestjs/common';
import {Test} from '@nestjs/testing';
import {AdminLocationsController,AdminLocationsService,deletionReason} from '../dist/locations/admin-locations.js';
import {JwtAuthGuard} from '../dist/auth/guards/jwt-auth.guard.js';
import {RolesGuard} from '../dist/auth/guards/roles.guard.js';
const actor={id:'e7c84b7d-ec1c-4f6a-a271-9ada0c643550',role:'ADMIN'};
const row={code:'T01',name:'Địa phương thử',provinceCode:null,provinceName:null,hotelCount:0,destinationCount:0,districtCount:0,hasCenter:false};
test('deletion policy protects all links including archived destinations and centers',()=>{
  assert.equal(deletionReason(row),null);
  for(const patch of [{hotelCount:1},{destinationCount:1},{districtCount:1},{hasCenter:true}])assert.ok(deletionReason({...row,...patch}));
});
function fixture(initial=row,active=true){let current={...initial},deleted=false;const audits=[];const tx={user:{findFirst:async()=>active?{id:actor.id}:null},$queryRaw:async()=>deleted?[]:[{...current}],province:{findUnique:async()=>null,updateMany:async({data})=>{current={...current,...data};return{count:1}},deleteMany:async()=>{deleted=true;return{count:1}}},district:{},auditLog:{create:async({data})=>audits.push(data)}};return {service:new AdminLocationsService({$transaction:async fn=>fn(tx)}),audits,isDeleted:()=>deleted};}
test('linked province cannot be deleted, no mutation or audit',async()=>{for(const patch of [{hotelCount:2},{destinationCount:1},{districtCount:1},{hasCenter:true}]){const f=fixture({...row,...patch});await assert.rejects(f.service.remove(actor,'province',row.code,{expectedName:row.name}),e=>e.getStatus()===409);assert.equal(f.isDeleted(),false);assert.equal(f.audits.length,0)}});
test('unused province can be deleted and audited; stale name rejects',async()=>{const f=fixture();await assert.rejects(f.service.remove(actor,'province',row.code,{expectedName:'Tên cũ'}),e=>e.getStatus()===409);await f.service.remove(actor,'province',row.code,{expectedName:row.name});assert.equal(f.isDeleted(),true);assert.equal(f.audits[0].action,'PROVINCE_DELETED')});
test('rename keeps code and records before/after; inactive administrator rejected',async()=>{const f=fixture();const r=await f.service.rename(actor,'province',row.code,{name:'Tên mới',expectedName:row.name});assert.equal(r.data.code,row.code);assert.equal(r.data.name,'Tên mới');assert.equal(f.audits[0].beforeData.name,row.name);assert.equal(f.audits[0].afterData.name,'Tên mới');const inactive=fixture(row,false);await assert.rejects(inactive.service.list(actor),e=>e.getStatus()===403)});
test('district requires existing parent',async()=>{const f=fixture();await assert.rejects(f.service.create(actor,'district',{code:'D01',name:'Huyện thử',provinceCode:'NONE'}),e=>e.getStatus()===400)});
test('HTTP routes, roles, validation and immutable codes/parents',async()=>{
 const calls=[];const service={list:async()=>({provinces:[],districts:[]}),create:async(...args)=>{calls.push(args);return{}},rename:async(...args)=>{calls.push(args);return{}},remove:async(...args)=>{calls.push(args);return{}}};
 const module=await Test.createTestingModule({controllers:[AdminLocationsController],providers:[RolesGuard,{provide:AdminLocationsService,useValue:service}]}).overrideGuard(JwtAuthGuard).useValue({canActivate(ctx){const req=ctx.switchToHttp().getRequest();if(!req.headers['x-test-role'])throw new UnauthorizedException();req.user={...actor,role:req.headers['x-test-role']};return true}}).compile();const app=module.createNestApplication({logger:false});app.setGlobalPrefix('api');app.useGlobalPipes(new ValidationPipe({whitelist:true,forbidNonWhitelisted:true,transform:true}));await app.listen(0,'127.0.0.1');
 try{const base=await app.getUrl()+'/api/management/locations';const req=(path='',method='GET',role,body)=>fetch(base+path,{method,headers:{...(role?{'x-test-role':role}:{}),...(body?{'content-type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})});
 assert.equal((await req()).status,401);for(const role of ['STAFF','CUSTOMER'])assert.equal((await req('','GET',role)).status,403);assert.equal((await req('','GET','ADMIN')).status,200);
 assert.equal((await req('/provinces','POST','ADMIN',{code:'bad code',name:'Tỉnh thử'})).status,400);assert.equal((await req('/districts','POST','ADMIN',{code:'D01',name:'Huyện thử'})).status,400);
 assert.equal((await req('/provinces','POST','ADMIN',{code:'01',name:'Tỉnh thử'})).status,201);assert.equal((await req('/districts','POST','ADMIN',{code:'D01',name:'Huyện thử',provinceCode:'01'})).status,201);
 assert.equal((await req('/districts/D01','PATCH','ADMIN',{name:'Tên mới',expectedName:'Huyện thử',provinceCode:'02'})).status,400);assert.equal((await req('/provinces/01','PATCH','ADMIN',{name:'Tên mới',expectedName:'Tỉnh thử'})).status,200);assert.equal((await req('/districts/D01','PATCH','ADMIN',{name:'Tên mới',expectedName:'Huyện thử'})).status,200);
 assert.equal((await req('/provinces/01','DELETE','ADMIN',{})).status,400);assert.equal((await req('/districts/D01','DELETE','STAFF',{expectedName:'Tên mới'})).status,403);assert.equal((await req('/districts/D01','DELETE','ADMIN',{expectedName:'Tên mới'})).status,200);assert.equal((await req('/provinces/01','DELETE','ADMIN',{expectedName:'Tên mới'})).status,200);assert.equal(calls.length,6);
 }finally{await app.close()}
});
