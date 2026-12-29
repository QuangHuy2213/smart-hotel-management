import { useEffect, useRef, useState } from 'react';
import { isAxiosError } from 'axios';
import {samplePhotos} from '../../api/demoPhotos';
import http from '../../api/http';
import './MlDemoV3.css';

const names = {popularity:'Phổ biến',content:'Nội dung',svd:'SVD',hybrid:'Hybrid V3'};
const columns = {precision:'Precision',recall:'Recall',ndcg:'NDCG',hitRate:'Hit Rate',coverage:'Coverage'};
const events={VIEW:'Xem',CLICK:'Nhấp',FAVORITE:'Yêu thích',UNFAVORITE:'Bỏ thích',BOOKING:'Đặt phòng',REVIEW:'Đánh giá'};
type Metric=keyof typeof columns;
type Counts=Partial<Record<keyof typeof events,number>>;
type Snapshot={audit:{name:string;hotel:number;room:number}[];count:number;extra:boolean;version:string};
type Hotel={id:string;roomOnly:number[];stars:number;name:string;price:number;photo:string|null;province:number;amenities:number[]};
type Row={contribution:number;learned:number;index:number;score:number;content:number;cosine:number|null;seen:boolean};
type Profile={distinct:number;place:number;budget:number;amenities:number[];top:Row[];events:Counts};
type Demo={
  tuning:{dimensions:number;alpha:number;ndcg:number}[];validationNdcg:number;source:'synthetic';users:number;catalogHotels:number;totalEvents:number;seed:number;
  trainEvents:number;validationEvents:number;testEvents:number;validationUsers:number;
  evaluatedUsers:number;dimensions:number;alpha:number;version:string;modelHotels:number;
  metrics:Record<keyof typeof names,Record<Metric,number>>;eventCounts:Counts;
  profiles:Profile[];hotels:Hotel[];places:string[];features:string[];
};
const percent=(n:number)=>(n*100).toFixed(2)+'%';
const price=(n:number)=>n.toLocaleString('vi-VN')+' đ';
const stats=(counts:Counts)=>(Object.keys(events) as (keyof Counts)[]).map(k=>events[k]+' '+(counts[k]??0)).join(' · ');
function reason(p:Profile,h:Hotel,row:Row,r:Demo){
  const reasons:string[]=[];
  if(row.cosine!==null)reasons.push('Cosine SVD '+row.cosine.toFixed(4));
  if(row.cosine===null||r.alpha<1){
    if(p.place===h.province)reasons.push('Cùng khu vực thường quan tâm');
    if(Math.abs(h.price-p.budget)<=.25*p.budget)reasons.push('Giá trong khoảng ±25% mức thường xem');
    const common=p.amenities.filter(k=>h.amenities.includes(k));
    if(common.length)reasons.push(common.map(k=>r.features[k]+(h.roomOnly.includes(k)?' (tùy hạng phòng)':'')).join(', '));
    reasons.push('Nội dung '+row.content.toFixed(2)+'/100');
    if(row.cosine===null)reasons.push('Thiếu vector, dùng nội dung');
  }
  return reasons.join(' · ');
}
function Guest({r,index,other,label,onChange}:{r:Demo;index:number;other:number;label:string;onChange:(i:number)=>void}){
 const p=r.profiles[index];
 return <article className="vnGuest">
   <label className="vnGuestSelect">Hồ sơ {label} <select aria-label={'Hồ sơ '+label} value={index} onChange={e=>onChange(Number(e.target.value))}>
    {r.profiles.map((_,i)=><option key={i} disabled={other===i} value={i}>Khách {i+1}</option>)}</select></label>
   <h4>{r.places[p.place]}</h4>
   <p className="vnBudget">{price(p.budget)}/đêm <small>Giá thường quan tâm</small></p>
   <p className="vnAmenities">{p.amenities.map(a=>r.features[a]).join(' · ')||'Chưa có thông tin tiện nghi'}</p>
   <details className="vnInlineDetails"><summary>{Object.values(p.events).reduce((a,b)=>a+b,0)} tương tác</summary><small>{stats(p.events)}</small><small>{p.distinct} mức điểm khác nhau trong {r.catalogHotels} khách sạn</small></details>
   {p.top.map((row,i)=>{
    const h=r.hotels[row.index]; const pic=samplePhotos(h.id,h.name)[0]?.url;
    return <div className="vnHotel" key={row.index}>
     <div className="vnPhoto">{(h.photo||pic)&&<img loading="lazy" src={h.photo||pic} alt="" referrerPolicy="no-referrer" onError={e=>{if(pic&&e.currentTarget.getAttribute('src')!==pic)e.currentTarget.src=pic;else e.currentTarget.hidden=true;}}/>}<span>{i+1}</span></div>
     <div><strong>{h.name}</strong><small>{r.places[h.province]} · Từ {price(h.price)}/đêm {h.stars>0&&" · "+h.stars+" sao"}{pic&&" · Có ảnh minh họa"}</small>
      <b>{row.score.toFixed(2)} điểm</b>
      <details className="vnInlineDetails"><summary>Vì sao gợi ý?</summary>
        <small>{row.seen?'Đã tương tác':'Chưa tương tác'} · {reason(p,h,row,r)}</small>
        <small>Nội dung {row.contribution.toFixed(2)} + SVD {row.learned.toFixed(2)} điểm sau khi nhân trọng số.</small>
      </details></div>
    </div>
   })}
 </article>;
}
function Tuning({r}:{r:Demo}){
 const alphas=[...new Set(r.tuning.map(t=>t.alpha))];
 return <details><summary>Cách chọn α · NDCG@5 tốt nhất trên tập xác thực {percent(r.validationNdcg)}</summary>
 <p>Hệ thống chọn cặp có NDCG@5 cao nhất trước khi kiểm tra. Nếu bằng nhau, ưu tiên α nhỏ hơn, sau đó chọn số chiều thấp hơn. Các ô được làm tròn khi hiển thị.</p>
 <div className="vnScroll"><table><thead><tr><th>Chiều SVD</th>{alphas.map(a=><th key={a}>α = {a}</th>)}</tr></thead>
 <tbody>{[...new Set(r.tuning.map(t=>t.dimensions))].map(d=><tr key={d}><th>{d}</th>{alphas.map(a=>{
 const t=r.tuning.find(x=>x.dimensions===d&&x.alpha===a);
 return <td key={a}>{t?(a===r.alpha&&d===r.dimensions?<mark>✓ {percent(t.ndcg)}</mark>:percent(t.ndcg)):'—'}</td>
 })}</tr>)}</tbody></table></div></details>
}
function Results({r}:{r:Demo}){
 const [a,setA]=useState(0),[b,setB]=useState(4),[metric,setMetric]=useState<Metric>('ndcg');
 const shared=r.profiles[a].top.filter(row=>r.profiles[b].top.some(x=>x.index===row.index)).length;
 const keys=Object.keys(names) as (keyof typeof names)[];
 const cos=r.profiles.flatMap(p=>p.top.map(x=>x.cosine)).filter((x):x is number=>x!==null);
 return <div className="vnResults">
  <div className="vnResultHeading"><h3>Kết quả mô phỏng</h3><span>Top 5 · Dữ liệu giả lập</span></div>
  <div className="vnKpis">
    <div><small>Hồ sơ giả lập</small><strong>{r.users.toLocaleString('vi-VN')}</strong></div>
    <div><small>Tương tác giả lập</small><strong>{r.totalEvents.toLocaleString('vi-VN')}</strong></div>
    <div><small>Hybrid NDCG@5</small><strong>{percent(r.metrics.hybrid.ndcg)}</strong></div>
  </div>
  <section className="vnResultCard" aria-label="So sánh thuật toán">
    <div className="vnResultHeading"><h4>So sánh 4 thuật toán</h4>
      <label>Chỉ số <select value={metric} onChange={e=>setMetric(e.target.value as Metric)}>{Object.entries(columns).map(([key,value])=><option key={key} value={key}>{value}@5</option>)}</select></label>
    </div>
    {keys.map(k=><div className={'vnBar'+(k==='hybrid'?' vnBarHybrid':'')} key={k}><strong>{names[k]}</strong><div><div style={{width:Math.max(0,Math.min(100,r.metrics[k][metric]*100))+'%'}}/></div><b>{percent(r.metrics[k][metric])}</b></div>)}
    <small>{{ndcg:'Ưu tiên khách sạn phù hợp ở vị trí cao.',precision:'Tỷ lệ gợi ý phù hợp trong 5 vị trí.',recall:'Tỷ lệ khách sạn mục tiêu được tìm thấy.',hitRate:'Tỷ lệ hồ sơ có ít nhất một kết quả trúng.',coverage:'Tỷ lệ danh mục xuất hiện trong các danh sách Top 5.'}[metric]} Thang đo 0–100%.</small>
    <details><summary>Chi tiết đánh giá và huấn luyện</summary>
      <p>{r.catalogHotels} khách sạn · {stats(r.eventCounts)}</p>
      <p>Huấn luyện {r.trainEvents} · Xác thực {r.validationEvents} · Kiểm tra {r.testEvents} tương tác. Hồ sơ hợp lệ ở hai tập sau: {r.validationUsers} và {r.evaluatedUsers}.</p>
      <div className="vnScroll"><table><thead><tr><th>Phương pháp</th>{Object.values(columns).map(v=><th key={v}>{v}@5</th>)}</tr></thead>
      <tbody>{keys.map(k=><tr key={k}><th>{names[k]}</th>{(Object.keys(columns) as Metric[]).map(m=><td key={m}>{percent(r.metrics[k][m])}</td>)}</tr>)}</tbody></table></div>
      <p>Trên tập xác thực, hệ thống chọn SVD {r.dimensions} chiều và α = {r.alpha} theo NDCG@5. {r.alpha===1?'Khi có vector, chỉ điểm SVD được dùng.':r.alpha===0?'Chỉ dùng nội dung.':'Điểm SVD có trọng số '+percent(r.alpha)+', phần còn lại là nội dung.'}</p>
      <Tuning r={r}/>
      <p>Điểm cuối = (1 − α) × điểm nội dung + α × điểm SVD. Khi α = 0, cosine chỉ để tham khảo.</p>
      <small>Điểm nội dung tổng hợp theo lịch sử có trọng số. Mỗi cặp khách sạn được so theo tỉnh thành (45%), giá (30%) và đặc trưng chung như tiện nghi, khu vực cấp huyện và hạng sao (25%).</small>
    </details>
  </section>
  <section className="vnResultCard" aria-label="So sánh đề xuất cá nhân hóa">
    <div className="vnResultHeading"><h4>Đề xuất cho hai khách hàng</h4><span>{shared}/5 khách sạn trùng</span></div>
    <p>Chọn hai hồ sơ để so sánh Top 5 đề xuất sau khi mô hình học lại trên toàn bộ mẫu.</p>
    <div className="vnPair"><Guest r={r} label="A" index={a} other={b} onChange={setA}/><Guest r={r} label="B" index={b} other={a} onChange={setB}/></div>
    <details><summary>Giải thích kết quả cá nhân hóa</summary>
      <small>Mức trùng lặp không đo độ chính xác. {r.modelHotels}/{r.catalogHotels} khách sạn có vector. {cos.length>0&&('Cosine trong Top 5 của toàn bộ hồ sơ từ '+Math.min(...cos).toFixed(4)+' đến '+Math.max(...cos).toFixed(4)+'. '+percent(cos.filter(v=>v>=.99).length/cos.length)+' số cặp có cosine từ 0,99 trở lên.')} Điểm xếp hạng không phải xác suất đặt phòng.</small>
      <small>Điểm SVD = 50 × (cosine + 1). Nếu thiếu vector, dùng điểm nội dung. Mỗi tỉnh được ưu tiên tối đa 3 vị trí trước khi bổ sung. Thông tin giá và tiện nghi mô tả hoạt động giả lập.</small>
    </details>
  </section>
 </div>;
}
export default function MlDemoV3(){
 const [snapshot,setSnapshot]=useState<Snapshot|null>(null);
 const [r,setResult]=useState<Demo|null>(null); const [users,setUsers]=useState(100);
 const [message,setMessage]=useState(''),[stage,setStage]=useState(''),[seconds,setSeconds]=useState(0);
 const active=useRef<AbortController|null>(null);
 const busy=!!stage;
 useEffect(()=>{if(!busy)return;const timer=setInterval(()=>setSeconds(s=>s+1),1000);return ()=>clearInterval(timer)},[busy]);
 function reset(){
   active.current?.abort();active.current=null;setResult(null);setStage('');setSeconds(0);
   setUsers(100);
   setMessage(busy?'Đã ngừng chờ. Máy chủ sẽ tự dọn khi tác vụ kết thúc.':'Đã xóa kết quả khỏi tab hiện tại.');
 }
 async function run(train:boolean){
   if(active.current)return;
   const c=new AbortController();active.current=c;
   setResult(null);setMessage('');setSeconds(0);setStage('Đang kiểm tra danh mục');
   try{
     const {data:s}=await http.get<Snapshot>('/management/ml/demo-v3/catalog',{signal:c.signal,timeout:60000});
     if(c.signal.aborted)return;
     setSnapshot(s);
     if(!train||s.count!==107)return;
     setStage('Đã đọc 107 khách sạn · Đang tạo tương tác, huấn luyện và đánh giá V3');
     const {data}=await http.post<Demo>('/management/ml/demo-v3',{version:s.version,users},{signal:c.signal,timeout:145000});
     if(c.signal.aborted)return;
     if(data.source!=='synthetic'||data.hotels?.length!==107||data.profiles?.length!==users||data.version!==s.version||data.seed!==42)throw new Error();
     if(!data.tuning?.length||data.profiles[0].distinct===undefined)throw new Error();
     setResult(data);setMessage('Hoàn tất. Máy chủ đã dọn dữ liệu huấn luyện tạm.');
   }catch(e){
     if(c.signal.aborted)return;
     const msg=isAxiosError(e)?e.response?.data?.message:null;
     setMessage(typeof msg==='string'?msg:'Không nhận được báo cáo. Kiểm tra kết nối và phiên bản dịch vụ.');
   }finally{if(active.current===c){active.current=null;setStage('');}}
 }
 useEffect(()=>{void run(false);return ()=>{active.current?.abort();active.current=null}},[]);
 return <section className="vnDemo">
  <h3>Mô phỏng gợi ý khách sạn</h3>
  <p className="vnDisclaimer">Dữ liệu hành vi giả lập, danh mục khách sạn từ website. Không ghi Supabase, không kích hoạt mô hình.</p>
  <div className="vnRunCard">
    <div className="vnRunStatus"><span>Danh mục khách sạn</span><strong>{snapshot? snapshot.count+'/107': '—/107'}</strong>
      <small>{snapshot?.count===107?'Sẵn sàng mô phỏng':snapshot?'Chưa đủ khách sạn hợp lệ':'Chưa tải danh mục'}</small></div>
    <fieldset disabled={busy} className="vnControls"><label>Số hồ sơ giả lập <select value={users} onChange={e=>setUsers(Number(e.target.value))}>{[30,60,100,150,200].map(n=><option key={n}>{n}</option>)}</select></label></fieldset>
    <div className="vnActions">
     <button type="button" disabled={busy||snapshot?.count!==107} onClick={()=>void run(true)}>{r?'Chạy lại mô phỏng':'Chạy mô phỏng'}</button>
     <button type="button" disabled={busy} onClick={()=>void run(false)}>Tải lại danh mục</button>
     {(r||busy)&&<button type="button" onClick={reset}>{busy?'Ngừng chờ':'Xóa kết quả'}</button>}
    </div>
  </div>
  {busy&&<progress aria-label="Đang xử lý"/>}
  {(busy||message)&&<p className="vnStatus" role="status">{busy?stage+' · '+seconds+' giây':message}</p>}
  {r&&<Results key={r.seed} r={r}/>}
  <details className="vnExtras"><summary>Thông tin dữ liệu mô phỏng</summary>
    {snapshot&&<p><b>{snapshot.count}/107 khách sạn</b> {snapshot.extra?'· Chọn 107 cơ sở đủ điều kiện đầu tiên theo thứ tự gợi ý của website.':snapshot.count<107?'· Chưa đủ khách sạn có phòng hợp lệ. Không tự thêm cơ sở giả.':''} · Phiên bản danh mục {snapshot.version.slice(0,8)}</p>}
    {snapshot?.audit&&<details><summary>Kiểm tra tiện nghi · {snapshot.audit.filter(x=>!x.hotel&&!x.room).length}/{snapshot.count} khách sạn thiếu thông tin</summary>
    <p>Tiện nghi chỉ ghi nhận ở hạng phòng có thể thay đổi theo phòng khách chọn.</p>
    <div className="vnScroll vnAudit"><table><thead><tr><th>Khách sạn</th><th>Ở cấp khách sạn</th><th>Bổ sung từ hạng phòng</th></tr></thead>
    <tbody>{[...snapshot.audit].sort((a,b)=>a.hotel+a.room-b.hotel-b.room).map((x,i)=><tr key={i}><th>{x.name}</th><td>{x.hotel}</td><td>{x.room}</td></tr>)}</tbody></table></div></details>}
    {r&&<details><summary>Ảnh minh họa các khách sạn demo trong danh mục</summary>{r.hotels.map(h=>{
     const pics=samplePhotos(h.id,h.name);return pics.length?<div key={h.id}><strong>{h.name}</strong><div className="vnPics">{pics.map(x=><img key={x.id} loading="lazy" src={x.url} alt={x.altText}/>)}</div></div>:null
    })}</details>}
    <small>Tải lại danh mục, chạy lại, đổi tab quản trị hoặc tải lại trang sẽ xóa kết quả cũ. Cùng số hồ sơ, danh mục và cấu hình sẽ tái lập dữ liệu mô phỏng cố định.</small>
  </details>
 </section>
}
