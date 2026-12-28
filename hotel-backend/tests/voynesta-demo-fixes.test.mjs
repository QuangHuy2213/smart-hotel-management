import 'reflect-metadata';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { websiteAvailableRoomWhere } from '../dist/hotel-access/hotel-booking-policy.js';
import { runSyntheticV3, demoCatalog } from '../dist/business/ml-demo-v3.js';
import { HotelsService } from '../dist/hotels/hotels.service.js';
import { Prisma } from '../dist/generated/prisma/client.js';

test('Inventory uses exact trigger interval, blocking work, parameterized dates and scope', async () => {
  let query;
  const result = await websiteAvailableRoomWhere({$queryRaw: async (sql) => {
    query=sql; return [{id:'room-102'},{id:'room-105'}];
  }},new Date('2026-12-29T00:00:00Z'),new Date('2026-12-30T00:00:00Z'),'hotel-id');
  assert.deepEqual(result,{id:{in:['room-102','room-105']},isActive:true});
  assert.match(query.sql,/span\.ends_at <= CURRENT_TIMESTAMP/);
  assert.match(query.sql,/span\.starts_at </);
  assert.match(query.sql,/COALESCE\(d\.arrival_at/);
  assert.match(query.sql,/COALESCE\(d\.departure_at/);
  assert.match(query.sql,/t\.blocks_room/);
  assert.match(query.sql,/hold_expires_at > CURRENT_TIMESTAMP/);
  assert.deepEqual(query.values,['hotel-id','2026-12-30','2026-12-29']);
});
test('Simulation API uses fixed seed even if old client sends seed 41',async()=>{
  const rows=Array.from({length:107},(_,i)=>({id:String(i).padStart(3,'0'),name:'hotel '+i,districtCode:'d',starRating:3,provinceCode:'p',province:{name:'P'},images:[],amenities:[],roomTypes:[{basePrice:500000,amenities:[]}]}));
  const prisma={hotel:{findMany:async()=>rows}};
  const snapshot=await demoCatalog(prisma);
  const originalFetch=global.fetch, oldUrl=process.env.ML_SERVICE_URL, oldSecret=process.env.ML_SERVICE_SECRET;
  process.env.ML_SERVICE_URL='https://example.invalid';process.env.ML_SERVICE_SECRET='x'.repeat(32);
  const seen=[];
  global.fetch=async (_url,opts)=>{
    const body=JSON.parse(opts.body);seen.push(body.seed);
    return {ok:true,status:200,json:async()=>({source:'synthetic',schemaVersion:3,status:'ok',profiles:Array(body.users).fill({}),seed:body.seed,catalogHotels:107,users:body.users,metrics:{}})};
  };
  try {
    await runSyntheticV3(prisma,{users:100,version:snapshot.version,seed:41});
    await runSyntheticV3(prisma,{users:100,version:snapshot.version});
    assert.deepEqual(seen,[42,42]);
  } finally {
    global.fetch=originalFetch;
    if(oldUrl===undefined)delete process.env.ML_SERVICE_URL;else process.env.ML_SERVICE_URL=oldUrl;
    if(oldSecret===undefined)delete process.env.ML_SERVICE_SECRET;else process.env.ML_SERVICE_SECRET=oldSecret;
  }
});
test('Product preview read-only; apply skips existing names, includes audit and is repeatable',async()=>{
  const rows=[{name:'nước suối',id:'existing',price:12345,stock:8}];
  const audit=[];
  const tx={
    hotelModule:{findUnique:async()=>({isEnabled:true})},
    hotelProduct:{findMany:async()=>rows.map(({name})=>({name})),
      create:async({data})=>{
        const row={...data,id:'created-'+rows.length,price:new Prisma.Decimal(data.price),costPrice:new Prisma.Decimal(data.costPrice),barcode:null,imageUrl:null};
        rows.push(row);return row;
      }},
    auditLog:{create:async({data})=>audit.push(data)},
  };
  const svc=new HotelsService({},{});svc.writableHotel=async()=>({id:'hotel',name:'Demo'});svc.write=async(fn)=>fn(tx);
  const actor={id:'staff'};
  const preview=await svc.demoProducts(actor,'hotel',false);
  assert.equal(preview.items.length,10);assert.equal(preview.skipped,1);assert.equal(rows.length,1);assert.equal(audit.length,0);
  const result=await svc.demoProducts(actor,'hotel',true);
  assert.equal(result.created,9);assert.equal(rows.length,10);assert.equal(audit.length,9);
  assert.equal(rows[0].price,12345);
  const repeat=await svc.demoProducts(actor,'hotel',true);
  assert.equal(repeat.created,0);assert.equal(repeat.skipped,10);assert.equal(audit.length,9);
});

test('Booking groups apply at database filter before pagination',async()=>{
  const {BookingsService}=await import('../dist/bookings/bookings.service.js');
  const filters=[];
  const svc=new BookingsService({booking:{
    updateMany:async()=>({count:0}),
    findMany:async(params)=>{filters.push(params);return [];},
    count:async()=>0,
  }},{});
  for(const group of ['CURRENT','COMPLETED','CLOSED'])
    await svc.findMyBookings('customer',{page:2,limit:10,group});
  assert.deepEqual(filters.map(x=>x.where),[
    {userId:'customer',status:{in:['PENDING_PAYMENT','CONFIRMED','CHECKED_IN']}},
    {userId:'customer',status:'CHECKED_OUT'},
    {userId:'customer',status:{in:['CANCELLED','EXPIRED','NO_SHOW']}},
  ]);
  assert.ok(filters.every(x=>x.skip===10&&x.take===10));
});
