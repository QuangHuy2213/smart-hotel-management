import 'reflect-metadata';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ValidationPipe, UnauthorizedException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { AdminDestinationsController, DestinationsController, DestinationsService, destinationImageUrl } from '../dist/discovery/destinations.js';
import { JwtAuthGuard } from '../dist/auth/guards/jwt-auth.guard.js';
import { RolesGuard } from '../dist/auth/guards/roles.guard.js';

const sample = {name:'Điểm đến kiểm thử',slug:'diem-den-kiem-thu',provinceCode:'01',districtCode:null,category:'CITY',imageUrl:null,summary:'',description:'',status:'ACTIVE',featured:true,sortOrder:1};
const id = 'e7c84b7d-ec1c-4f6a-a271-9ada0c643550';
test('HTTPS only, reject unsafe image URL schemes and credentials',()=>{
  assert.equal(destinationImageUrl(null),null);
  assert.equal(destinationImageUrl('https://example.com/a.jpg'),'https://example.com/a.jpg');
  for(const url of ['http://example.com/a.jpg','javascript:alert(1)','data:image/png;base64,aaa','https://user:secret@example.com/a.jpg','abc'])assert.throws(()=>destinationImageUrl(url));
});
test('public listing strips administrative properties and queries only ACTIVE destinations',async()=>{
  let sql='';
  const service=new DestinationsService({$queryRaw:async(strings)=>{sql=strings.join(' ');return [{...sample,id,provinceName:'Tỉnh thử',districtName:null,activeHotelCount:1,hotelCount:9,revision:2,updatedAt:new Date()}]}});
  const {data}=await service.publicList();
  assert.match(sql,/WHERE d.status = 'ACTIVE'/);
  assert.equal(data.length,1);assert.equal(data[0].activeHotelCount,1);
  for(const key of ['hotelCount','revision','status','updatedAt'])assert.ok(!(key in data[0]));
});
test('HTTP registration, public access, admin-only CRUD, validation and revision',async()=>{
  const calls=[];
  const module=await Test.createTestingModule({controllers:[DestinationsController,AdminDestinationsController],providers:[RolesGuard,{provide:DestinationsService,useValue:{publicList:async()=>({data:[]}),adminList:async()=>({data:[]}),save:async(...args)=>{calls.push(args);return {message:'ok'}}}}]}).overrideGuard(JwtAuthGuard).useValue({canActivate(ctx){const req=ctx.switchToHttp().getRequest();if(!req.headers['x-test-role'])throw new UnauthorizedException();req.user={id,role:req.headers['x-test-role']};return true}}).compile();
  const app=module.createNestApplication({logger:false});
  app.setGlobalPrefix('api');app.useGlobalPipes(new ValidationPipe({whitelist:true,forbidNonWhitelisted:true,transform:true}));
  await app.listen(0,'127.0.0.1');
  try{
    const base=await app.getUrl()+'/api';
    async function req(path,method='GET',role,body){return fetch(base+path,{method,headers:{...(role?{'x-test-role':role}:{}),...(body?{'content-type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})})}
    assert.equal((await req('/destinations')).status,200);
    assert.equal((await req('/management/destinations')).status,401);
    assert.equal((await req('/management/destinations','GET','CUSTOMER')).status,403);
    assert.equal((await req('/management/destinations','POST','STAFF',sample)).status,403);
    assert.equal((await req('/management/destinations','GET','ADMIN')).status,200);
    assert.equal((await req('/management/destinations','POST','ADMIN',{...sample,name:' ',slug:'Bad Slug'})).status,400);
    assert.equal((await req('/management/destinations','POST','ADMIN',{...sample,sortOrder:-1})).status,400);
    assert.equal((await req('/management/destinations','POST','ADMIN',{...sample,unexpected:'x'})).status,400);
    assert.equal((await req('/management/destinations','POST','ADMIN',sample)).status,201);
    assert.equal((await req('/management/destinations/'+id,'PATCH','ADMIN',sample)).status,400);
    assert.equal((await req('/management/destinations/'+id,'PATCH','ADMIN',{...sample,expectedRevision:0})).status,200);
    assert.equal(calls.length,2);assert.equal(calls[1][3],0);
  }finally{await app.close()}
});
