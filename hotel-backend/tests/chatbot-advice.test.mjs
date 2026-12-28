import test from 'node:test';
import assert from 'node:assert/strict';
import { ChatbotService } from '../dist/chatbot/chatbot.service.js';
import { parseIntent, vietnamToday } from '../dist/chatbot/chatbot-intent.js';
import { shiftDay, localAdvice } from '../dist/chatbot/chatbot-advice.js';
process.env.CHATBOT_ENABLED='true';
delete process.env.GEMINI_API_KEY;
const user=(id='u1')=>({id,email:'test@example.test',fullName:'Test',role:'CUSTOMER'});
const session='11111111-1111-4111-8111-111111111111';
const stay={checkIn:shiftDay(vietnamToday(),1),checkOut:shiftDay(vietnamToday(),2),adults:2,children:0,roomCount:1};
const room=(name,price)=>({name,basePrice:price,maxAdults:2,maxChildren:1});
const hotel=(id,name,price,amenities=['Hồ bơi'],location='Nha Trang',modules=['PRODUCTS'])=>({
  id,name,slug:id,addressLine:location,averageRating:4.5,reviewCount:25,
  province:{name:location},district:{name:location},images:[{url:'https://example.test/hotel.png'}],
  amenities:amenities.map(name=>({amenity:{name}})),modules:modules.map(code=>({code})),
  roomTypes:[room('Standard',price),room('Deluxe',price+100000)]
});
const all=[hotel('a','Ha Van Hotel Nha Trang',650000),hotel('b','Queen Ann Hotel Nha Trang',700000),hotel('c','Khách sạn Hà Nội',500000,[],'Hà Nội',[]),hotel('d','Larosa Nha Trang',900000)];
const fixture=({personalized=true,overdue=false}={})=>{
  let productReads=0, rankReads=0;
  const inv=[];
  const db={hotel:{findMany:async args=>{assert.equal(args.where.status,'ACTIVE');return all;}},hotelProduct:{findMany:async args=>{
    productReads++;assert.equal(args.where.hotelId,'a');assert.equal(args.where.isActive,true);
    assert.equal(args.where.hotel.is.modules.some.code,'PRODUCTS');
    assert.equal(args.select.costPrice,undefined);
    return [{id:'water',name:'Nước suối',unit:'chai',price:10000,stock:5,imageUrl:'https://example.test/water.png',category:'Đồ uống'}];
  }}};
  const rec={list:async (actor,query,readOnly)=>{
    rankReads++;assert.equal(readOnly,true);assert.equal(query.limit,300);
    return {personalized,modelVersion:'test',method:'Hybrid V3',data:all.map((h,i)=>({id:h.id,score:[10,90,100,50][i],reasons:['Lý do gợi ý thử nghiệm'],breakdown:{mode:'v3'}}))};
  }};
  const avail={search:async q=>{
    inv.push(q);
    const h=all.find(x=>x.id===q.hotelId);
    const rooms=overdue&&h.id==='a'?h.roomTypes.filter(r=>r.name==='Deluxe'):h.roomTypes;
    return {data:rooms.map(r=>({...r,averageNightlyPrice:r.basePrice,availableRoomCount:3}))};
  }};
  const svc=new ChatbotService(db,avail,rec);
  const msg=(text,extra={},actor=user())=>svc.message(actor,{message:text,conversationId:session,...extra});
  return {svc,msg,inv,get products(){return productReads},get ranks(){return rankReads}};
};
const override=(svc,intent)=>{svc.classify=async()=>parseIntent(intent);};

test('lọc tiêu chí rồi xếp hạng ML chỉ đọc; không vượt ngân sách hay địa điểm',async()=>{
  const f=fixture();override(f.svc,{intent:'search',destination:'Nha Trang',maxPrice:800000,amenities:['Hồ bơi'],...stay});
  const r=await f.msg('Tìm ở Nha Trang dưới 800k');
  assert.deepEqual(r.hotels.map(h=>h.id),['b','a']);
  assert.equal(r.personalized,true);assert.match(r.ranking,/mô hình/);
  assert.ok(r.hotels[0].reasons.some(x=>x.includes('Lý do gợi ý')));
  assert.ok(f.inv.every(q=>q.checkIn===stay.checkIn));
});
test('tắt cá nhân hóa: không sắp xếp bằng lịch sử hoặc gắn lý do ML',async()=>{
  const f=fixture({personalized:false});override(f.svc,{intent:'search',destination:'Nha Trang',maxPrice:800000,...stay});
  const r=await f.msg('Tìm khách sạn');assert.equal(r.personalized,false);
  assert.equal(r.hotels[0].id,'a');assert.ok(r.hotels.every(h=>!h.reasons.includes('Lý do gợi ý thử nghiệm')));
});
test('ngữ cảnh tiếp nối, so sánh 2 khách sạn đầu và cách ly tài khoản',async()=>{
  const f=fixture();override(f.svc,{intent:'search',destination:'Nha Trang',...stay});
  await f.msg('Tìm ở Nha Trang');
  f.svc.classify=async()=>{throw new Error('Gemini unavailable')};
  const follow=await f.msg('Dưới 800k');assert.match(follow.criteria,/Nha Trang/);assert.match(follow.criteria,/800\.000/);
  assert.equal(follow.hotels.length,2);assert.ok(follow.hotels.every(h=>h.stay.checkIn===stay.checkIn));
  const compare=await f.msg('So sánh 2 khách sạn đầu');assert.equal(compare.hotels.length,2);assert.match(compare.text,/Ha Van/);assert.match(compare.text,/Queen Ann/);
  const other=await f.msg('So sánh 2 khách sạn đầu',{},user('u2'));assert.equal(other.hotels.length,0);
  const reset=await f.msg('So sánh 2 khách sạn đầu',{conversationId:'22222222-2222-4222-8222-222222222222'});assert.equal(reset.hotels.length,0);
});
test('Standard hết -> Deluxe, giữ ngày, ngân sách, số khách và đánh dấu thay thế',async()=>{
  const f=fixture({overdue:true});override(f.svc,{intent:'search',hotelName:'Ha Van Hotel Nha Trang',roomTypeName:'Standard',maxPrice:800000,...stay});
  const r=await f.msg('Standard ở Ha Van Hotel Nha Trang');assert.equal(r.hotels[0].roomType,'Deluxe');assert.equal(r.hotels[0].alternative,true);
  assert.equal(r.hotels[0].price,750000);assert.equal(r.hotels[0].stay.checkIn,stay.checkIn);
});
test('tra sản phẩm đúng khách sạn từ trang hiện tại và không đọc module chưa bật',async()=>{
  const f=fixture();const r=await f.msg('Xem sản phẩm khách sạn này',{hotelSlug:'a'});
  assert.equal(r.productHotel.slug,'a');assert.equal(r.products[0].price,10000);assert.equal(r.products[0].inStock,true);assert.equal(f.products,1);
  const off=await f.msg('Xem sản phẩm khách sạn này',{hotelSlug:'c'});assert.equal(off.products.length,0);assert.equal(f.products,1);
});
test('không khẳng định hết phòng khi thiếu ngày; chỉ hiển thị giá tham khảo',async()=>{
  const f=fixture();override(f.svc,{intent:'search',destination:'Nha Trang',maxPrice:800000});
  const r=await f.msg('Tìm khách sạn');assert.ok(r.hotels.length);assert.ok(r.hotels.every(h=>h.available===undefined));assert.match(r.text,/chưa kiểm tra/);
  assert.equal(f.inv.length,0);
});
test('giữ hướng dẫn thanh toán và hỗ trợ không thực hiện thay đổi',async()=>{
  const f=fixture();assert.equal((await f.msg('Hướng dẫn thanh toán VNPay')).action,'bookings');
  assert.equal((await f.msg('Tôi muốn hủy đặt phòng')).action,'support');assert.equal(f.ranks,0);
});
test('lịch tiếp theo và kiểm tra mẫu parsing offline',()=>{
  const old=parseIntent({intent:'search',destination:'Nha Trang',...stay,maxPrice:800000});
  const r=localAdvice('Thử lịch hôm sau',old);assert.equal(r.checkIn,shiftDay(stay.checkIn,1));assert.equal(r.maxPrice,800000);
  const budget=localAdvice('Dưới 1 triệu',old,true);assert.equal(budget.maxPrice,1000000);assert.equal(budget.destination,'Nha Trang');
});
