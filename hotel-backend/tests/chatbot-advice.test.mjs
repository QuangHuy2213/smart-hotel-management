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
const fixture=({personalized=true,overdue=false,catalog=all}={})=>{
  const all=catalog;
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


const amenityCatalog=[
  hotel('a','Khách sạn Có hồ bơi',650000,['Hồ bơi','Wi-Fi miễn phí']),
  hotel('b','Khách sạn Không ghi nhận hồ bơi',700000,['Wi-Fi miễn phí','Bãi đỗ xe']),
  hotel('c','Khách sạn Chưa có thông tin',500000,[]),
  hotel('d','Khách sạn Có bể bơi',600000,['Bể bơi ngoài trời','Wi-Fi']),
];

test('không có hồ bơi: không trả khách sạn có hồ/bể bơi hoặc hồ sơ thiếu toàn bộ tiện nghi',async()=>{
  const f=fixture({catalog:amenityCatalog});
  f.svc.classify=async()=>{throw new Error('Không cần Gemini cho câu đơn giản');};
  const r=await f.msg('không có hồ bơi');
  assert.deepEqual(r.hotels.map(h=>h.id),['b']);
  assert.match(r.criteria,/Không ghi nhận Hồ bơi/);
  assert.match(r.text,/tiện nghi đã khai báo/);
  assert.ok(!r.hotels[0].reasons.some(x=>/Có Hồ bơi/.test(x)));
});

test('thay đổi tiện nghi tiếp nối giữ điểm đến, ngày, ngân sách và số khách',async()=>{
  const f=fixture({catalog:amenityCatalog});
  override(f.svc,{intent:'search',destination:'Nha Trang',maxPrice:800000,amenities:['Hồ bơi'],...stay});
  await f.msg('Tìm ở Nha Trang dưới 800k');
  const r=await f.msg('không có hồ bơi');
  assert.deepEqual(r.hotels.map(h=>h.id),['b']);
  assert.match(r.criteria,/Nha Trang/);
  assert.match(r.criteria,/800\.000/);
  assert.equal(r.hotels[0].stay.checkIn,stay.checkIn);
  const next=await f.msg('Dưới 750k');
  assert.deepEqual(next.hotels.map(h=>h.id),['b']);
});

test('không cần/bỏ hồ bơi khác với loại trừ hồ bơi; có hồ bơi khôi phục tiêu chí dương',()=>{
  const old=parseIntent({intent:'search',destination:'Nha Trang',amenities:['Hồ bơi','Wi-Fi'],...stay});
  const negative=localAdvice('không có bể bơi',old);
  assert.deepEqual(negative.amenities,['Wi-Fi']);
  assert.deepEqual(negative.excludedAmenities,['Hồ bơi']);
  for(const q of ['không cần hồ bơi','bỏ tiêu chí hồ bơi']) {
    const neutral=localAdvice(q,negative);
    assert.deepEqual(neutral.amenities,['Wi-Fi']);
    assert.deepEqual(neutral.excludedAmenities,[]);
  }
  const positive=localAdvice('có hồ bơi',negative);
  assert.ok(positive.amenities.includes('Hồ bơi'));
  assert.deepEqual(positive.excludedAmenities,[]);
});

test('câu có nhiều tiện nghi: áp dụng phủ định riêng từng tiện nghi',async()=>{
  const f=fixture({catalog:amenityCatalog});
  const r=await f.msg('không có hồ bơi nhưng có wifi');
  assert.deepEqual(r.hotels.map(h=>h.id),['b']);
  assert.match(r.criteria,/Có Wi-Fi/);
  assert.match(r.criteria,/Không ghi nhận Hồ bơi/);
  const both=localAdvice('không có hồ bơi và spa',parseIntent({intent:'search'}));
  assert.deepEqual(both.excludedAmenities,['Hồ bơi','Spa']);
});

test('Gemini trả nhầm tiện nghi dương: bộ lọc backend sửa lại yêu cầu rõ ràng',async()=>{
  const f=fixture({catalog:amenityCatalog});
  override(f.svc,{intent:'search',destination:'Nha Trang',amenities:['Hồ bơi','Wi-Fi']});
  const r=await f.msg('Tìm khách sạn ở Nha Trang không có hồ bơi nhưng có wifi');
  assert.deepEqual(r.hotels.map(h=>h.id),['b']);
});

test('không tự nới điều kiện loại trừ khi không có kết quả, kể cả tìm phương án khác',async()=>{
  const f=fixture();
  const r=await f.msg('không có hồ bơi');
  assert.deepEqual(r.hotels,[]);
  assert.match(r.text,/Không tự bỏ điều kiện/);
  const alternative=await f.msg('Tìm lựa chọn khác');
  assert.deepEqual(alternative.hotels,[]);
});

// New conversational layer: a fake Gemini HTTP response, no external API calls.
const mockGemini = async (t, answer, run, httpStatus=200) => {
  const old=process.env.GEMINI_API_KEY, oldFlag=process.env.CHATBOT_AI_REPLY_ENABLED;
  process.env.GEMINI_API_KEY='fake-local-test-key';
  delete process.env.CHATBOT_AI_REPLY_ENABLED;
  const calls=[];
  const original=globalThis.fetch;
  globalThis.fetch=async (url, opts)=>{
    calls.push({url,body:JSON.parse(opts.body)});
    if(httpStatus!==200)return new Response('',{status:httpStatus});
    return new Response(JSON.stringify({candidates:[{content:{parts:[{text:JSON.stringify({answer})}]}}]}),{status:200});
  };
  try { await run(calls); }
  finally {
    globalThis.fetch=original;
    if(old===undefined)delete process.env.GEMINI_API_KEY;else process.env.GEMINI_API_KEY=old;
    if(oldFlag===undefined)delete process.env.CHATBOT_AI_REPLY_ENABLED;else process.env.CHATBOT_AI_REPLY_ENABLED=oldFlag;
  }
};

test('Gemini sinh tư vấn tự nhiên, giữ toàn bộ kết quả backend và dùng đúng dữ liệu công khai',async t=>{
  await mockGemini(t,'Bạn có thể cân nhắc lựa chọn phù hợp với ngân sách. Bạn muốn kiểm tra ngày lưu trú không?',async calls=>{
    const f=fixture();
    override(f.svc,{intent:'search',destination:'Nha Trang',maxPrice:800000});
    const r=await f.msg('Tìm khách sạn ở Nha Trang');
    assert.equal(r.responseMode,'gemini');
    assert.match(r.aiAdvice,/ngân sách/);
    assert.match(r.text,/Giá cơ bản tham khảo/);
    assert.deepEqual(r.hotels.map(h=>h.id),['b','a']);
    assert.deepEqual(r.hotels.map(h=>h.price),[700000,650000]);
    assert.equal(calls.length,1);
    const payload=JSON.parse(calls[0].body.contents[0].parts[0].text);
    assert.equal(payload.evidence.hotels[0].price,700000);
    assert.equal(payload.evidence.hotels[0].id,undefined);
    assert.equal(payload.evidence.hotels[0].imageUrl,undefined);
    assert.equal(payload.user,undefined);
  });
});

test('Lỗi Gemini: vẫn trả kết quả xác minh và không gắn nhãn AI giả',async t=>{
  await mockGemini(t,'',async calls=>{
    const f=fixture();
    override(f.svc,{intent:'search',destination:'Nha Trang',maxPrice:800000});
    const r=await f.msg('Tìm khách sạn');
    assert.equal(r.responseMode,'fallback');
    assert.equal(r.aiAdvice,undefined);
    assert.deepEqual(r.hotels.map(h=>h.id),['b','a']);
    assert.equal(r.hotels[0].price,700000);
    assert.ok(calls.length>=1);
  },503);
});

test('Gemini sinh giá bịa: bỏ lời tư vấn AI, không đụng giá thật',async t=>{
  await mockGemini(t,'Giá chỉ 100.000 đồng và chắc chắn còn phòng.',async ()=>{
    const f=fixture();
    override(f.svc,{intent:'search',destination:'Nha Trang',maxPrice:800000});
    const r=await f.msg('Tìm khách sạn');
    assert.equal(r.responseMode,'fallback');
    assert.equal(r.aiAdvice,undefined);
    assert.equal(r.hotels[0].price,700000);
  });
});

test('Gemini không thể đưa tiện nghi bị loại trừ trở lại lời tư vấn',async t=>{
  await mockGemini(t,'Bạn nên chọn khách sạn có hồ bơi.',async ()=>{
    const f=fixture({catalog:amenityCatalog});
    const r=await f.msg('không có hồ bơi');
    assert.equal(r.responseMode,'fallback');
    assert.equal(r.aiAdvice,undefined);
    assert.deepEqual(r.hotels.map(h=>h.id),['b']);
  });
});

test('Tư vấn du lịch sử dụng câu trả lời Gemini và ghi rõ chỉ là tham khảo',async t=>{
  await mockGemini(t,'Bạn có thể dành một buổi nghỉ ngơi và một buổi khám phá thành phố. Bạn muốn đi cùng gia đình hay bạn bè?',async calls=>{
    const f=fixture();
    override(f.svc,{intent:'travel_advice',destination:'Nha Trang'});
    const r=await f.msg('Tư vấn lịch trình du lịch Nha Trang');
    assert.equal(r.responseMode,'gemini');
    assert.match(r.text,/khám phá thành phố/);
    assert.match(r.text,/Gợi ý tham khảo/);
    assert.deepEqual(r.hotels,[]);
    assert.equal(f.ranks,0);
    assert.equal(JSON.parse(calls[0].body.contents[0].parts[0].text).evidence,null);
  });
});

test('Lời chào/cảm ơn và trợ lý đối thoại qua Gemini đúng chế độ',async t=>{
  await mockGemini(t,'Không có gì! Bạn muốn mình giúp lựa chọn nơi lưu trú nào tiếp theo?',async calls=>{
    const f=fixture();
    const r=await f.msg('Cảm ơn bạn');
    assert.equal(r.responseMode,'gemini');
    assert.match(r.text,/Không có gì/);
    assert.equal(calls.length,1);
    assert.equal(f.ranks,0);
  });
});

test('Các nghiệp vụ thanh toán, hủy phòng không bị AI viết lại',async t=>{
  await mockGemini(t,'Đã thanh toán thành công',async calls=>{
    const f=fixture();
    const payment=await f.msg('Hướng dẫn thanh toán VNPay');
    assert.equal(payment.action,'bookings');assert.equal(payment.responseMode,'system');
    const support=await f.msg('Tôi muốn hủy đặt phòng');
    assert.equal(support.action,'support');assert.match(support.text,/không tự thay đổi/);
    assert.equal(calls.length,0);
  });
});

test('Từ chối gửi rõ ràng bí mật, nhưng không chặn ngày lưu trú hợp lệ',async t=>{
  await mockGemini(t,'Bạn muốn lựa chọn nào?',async calls=>{
    const f=fixture();
    const sensitive=await f.msg('password: my-test-password');
    assert.match(sensitive.text,/không gửi mật khẩu/);
    assert.equal(calls.length,0);
    override(f.svc,{intent:'search',destination:'Nha Trang',...stay});
    const r=await f.msg('Tìm phòng '+stay.checkIn+' - '+stay.checkOut);
    assert.ok(r.hotels.length);
    assert.equal(r.responseMode,'gemini');
  });
});

test('Lịch sử gửi Gemini được lọc thông tin nhạy cảm rõ ràng',async t=>{
  await mockGemini(t,'Bạn muốn bổ sung thông tin nào về chuyến đi?',async calls=>{
    const f=fixture();
    override(f.svc,{intent:'travel_advice'});
    const r=await f.msg('Tư vấn chuyến đi',{history:[
      {role:'user',text:'Email: test@example.com, điện thoại 0901234567'},
      {role:'user',text:'password: secret-demo'},
    ]});
    assert.equal(r.responseMode,'gemini');
    const body=JSON.stringify(calls[0].body);
    assert.ok(!body.includes('test@example.com'));
    assert.ok(!body.includes('0901234567'));
    assert.ok(!body.includes('secret-demo'));
  });
});

test('Câu hỏi tự nhiên đi qua hai lượt Gemini: phân loại rồi sinh lời tư vấn',async()=>{
  const old=process.env.GEMINI_API_KEY, oldFlag=process.env.CHATBOT_AI_REPLY_ENABLED;
  process.env.GEMINI_API_KEY='fake-local-test-key';
  delete process.env.CHATBOT_AI_REPLY_ENABLED;
  const original=globalThis.fetch;const calls=[];
  globalThis.fetch=async (url,opts)=>{
    const body=JSON.parse(opts.body);calls.push(body);
    const schema=body.generationConfig.responseJsonSchema;
    const output=schema.properties.intent
      ? parseIntent({intent:'search',destination:'Nha Trang',maxPrice:800000})
      : {answer:'Bạn muốn mình kiểm tra phòng theo ngày nào?'};
    return new Response(JSON.stringify({candidates:[{content:{parts:[{text:JSON.stringify(output)}]}}]}),{status:200});
  };
  try{
    const f=fixture();const r=await f.msg('Mình muốn đi chơi ở Nha Trang, tiền phòng khoảng tám trăm nghìn');
    assert.equal(calls.length,2);
    assert.equal(r.responseMode,'gemini');
    assert.match(r.aiAdvice,/theo ngày nào/);
    assert.deepEqual(r.hotels.map(h=>h.id),['b','a']);
  }finally{
    globalThis.fetch=original;
    if(old===undefined)delete process.env.GEMINI_API_KEY;else process.env.GEMINI_API_KEY=old;
    if(oldFlag===undefined)delete process.env.CHATBOT_AI_REPLY_ENABLED;else process.env.CHATBOT_AI_REPLY_ENABLED=oldFlag;
  }
});

test('Tắt sinh câu trả lời AI bằng biến cấu hình vẫn dùng được gợi ý backend',async t=>{
  await mockGemini(t,'Nội dung không được gọi',async calls=>{
    process.env.CHATBOT_AI_REPLY_ENABLED='false';
    const f=fixture();
    override(f.svc,{intent:'search',destination:'Nha Trang',maxPrice:800000});
    const r=await f.msg('Tìm khách sạn');
    assert.equal(calls.length,0);
    assert.equal(r.responseMode,'system');
    assert.deepEqual(r.hotels.map(h=>h.id),['b','a']);
  });
});

const aiResponse = output => new Response(JSON.stringify({
  candidates:[{content:{parts:[{text:JSON.stringify(output)}]}}],
}),{status:200});

async function withMockProvider(handler,run) {
  const vars=['GEMINI_API_KEY','GEMINI_MODEL','GEMINI_FALLBACK_MODEL','GEMINI_EXTRA_MODELS','GEMINI_REPLY_MODEL','CHATBOT_AI_REPLY_ENABLED'];
  const old=Object.fromEntries(vars.map(k=>[k,process.env[k]]));
  const original=globalThis.fetch,calls=[];
  process.env.GEMINI_API_KEY='fake-local-test-key';
  process.env.GEMINI_MODEL='gemini-3.5-flash-lite';
  process.env.GEMINI_FALLBACK_MODEL='gemini-3.8-flash';
  process.env.GEMINI_EXTRA_MODELS='gemini-3.6-flash';
  delete process.env.GEMINI_REPLY_MODEL;
  delete process.env.CHATBOT_AI_REPLY_ENABLED;
  globalThis.fetch=async (url,opts)=>{
    const model=url.match(/models\/([^:]+):/)[1];
    const body=JSON.parse(opts.body);
    const phase=body.generationConfig.responseJsonSchema.properties.intent?'classify':'reply';
    calls.push({model,phase});
    return handler({model,phase,calls});
  };
  try { await run(calls); } finally {
    globalThis.fetch=original;
    for(const k of vars) if(old[k]===undefined)delete process.env[k];else process.env[k]=old[k];
  }
}

test('Hai model lỗi 503: model thứ ba phân loại và tiếp tục sinh lời tư vấn thật',async()=>{
  await withMockProvider(({model,phase})=>{
    if(model!=='gemini-3.6-flash')return new Response('',{status:503});
    return aiResponse(phase==='classify'?parseIntent({intent:'search',destination:'Nha Trang',maxPrice:800000}):{answer:'Bạn muốn kiểm tra phòng theo ngày nào?'});
  },async calls=>{
    const f=fixture();const r=await f.msg('Mình muốn tìm nơi lưu trú ở Nha Trang');
    assert.equal(r.responseMode,'gemini');
    assert.deepEqual(r.hotels.map(h=>h.id),['b','a']);
    assert.deepEqual(calls.map(c=>c.model),['gemini-3.5-flash-lite','gemini-3.8-flash','gemini-3.6-flash','gemini-3.6-flash']);
  });
});

test('Tất cả model 503: retry một lần, tư vấn cặp đôi, giữ ngữ cảnh để lọc DB thật; không gọi thêm khi cooldown',async()=>{
  await withMockProvider(()=>new Response('',{status:503}),async calls=>{
    const f=fixture();
    const r=await f.msg('Tôi muốn đi Nha Trang với bạn gái, bạn tư vấn giúp tôi.');
    assert.equal(r.responseMode,'fallback');
    assert.match(r.text,/Nha Trang/);assert.match(r.text,/hai bạn/);assert.match(r.text,/ngân sách/);
    assert.equal(r.hotels.length,0);assert.equal(calls.length,4);
    const next=await f.msg('Dưới 800k');
    assert.equal(next.responseMode,'fallback');
    assert.match(next.criteria,/Nha Trang/);assert.match(next.criteria,/2 người lớn/);
    assert.deepEqual(next.hotels.map(h=>h.id),['b','a']);
    assert.equal(calls.length,4);
  });
});

test('Gemini 429 hết quota: chuyển model, không retry 429',async()=>{
  await withMockProvider(()=>new Response('',{status:429,headers:{'Retry-After':'60'}}),async calls=>{
    const f=fixture();const r=await f.msg('Tôi muốn đi Nha Trang với bạn gái, bạn tư vấn giúp tôi.');
    assert.equal(r.responseMode,'fallback');assert.equal(calls.length,3);
  });
});

test('Gemini 403: không thử lại bằng cùng API key, kể cả ở bước sinh trả lời',async()=>{
  await withMockProvider(()=>new Response('',{status:403}),async calls=>{
    const f=fixture();const r=await f.msg('Tôi muốn đi Nha Trang với bạn gái, bạn tư vấn giúp tôi.');
    assert.equal(r.responseMode,'fallback');assert.equal(calls.length,1);
  });
});

test('Không đoán điểm đến ngoài danh sách dự phòng',async()=>{
  const f=fixture();
  const r=await f.msg('Tôi muốn đi một địa điểm chưa biết, bạn tư vấn giúp tôi.');
  assert.equal(r.responseMode,'fallback');assert.equal(r.hotels.length,0);
  assert.equal(f.ranks,0);
});

test('Khi có đủ thông tin, lệnh tìm khách sạn giữ lại điểm đến và ngân sách của tư vấn trước',async()=>{
  const f=fixture();
  await f.msg('Tôi muốn đi Nha Trang với bạn gái, ngân sách dưới 800k');
  const r=await f.msg('Tìm khách sạn');
  assert.match(r.criteria,/Nha Trang/);
  assert.match(r.criteria,/800\.000/);
  assert.deepEqual(r.hotels.map(h=>h.id),['b','a']);
});

test('503 tạm thời rồi phục hồi ngay lần retry: AI vẫn được ưu tiên',async()=>{
  await withMockProvider(({phase,calls})=>{
    if(calls.length<=3)return new Response('',{status:503});
    return aiResponse(phase==='classify'?parseIntent({intent:'travel_advice',destination:'Nha Trang',adults:2}):{answer:'Hai bạn có thể chọn nơi lưu trú thuận tiện và yên tĩnh. Bạn muốn đi ngày nào?'});
  },async calls=>{
    const f=fixture();const r=await f.msg('Tôi muốn đi Nha Trang với bạn gái, bạn tư vấn giúp tôi.');
    assert.equal(r.responseMode,'gemini');
    assert.match(r.text,/Hai bạn/);
    assert.equal(calls.length,5);
    assert.equal(calls[3].model,calls[0].model);
    assert.equal(calls[4].model,calls[0].model);
  });
});

test('Model không tồn tại 404: chuyển model mà không retry model lỗi',async()=>{
  await withMockProvider(({model,phase})=>{
    if(model==='gemini-3.5-flash-lite')return new Response('',{status:404});
    return aiResponse(phase==='classify'?parseIntent({intent:'search',destination:'Nha Trang',maxPrice:800000}):{answer:'Bạn muốn kiểm tra phòng theo ngày nào?'});
  },async calls=>{
    const f=fixture();const r=await f.msg('Mình muốn tìm nơi lưu trú ở Nha Trang');
    assert.equal(r.responseMode,'gemini');
    assert.deepEqual(calls.map(c=>c.model),['gemini-3.5-flash-lite','gemini-3.8-flash','gemini-3.8-flash']);
  });
});
