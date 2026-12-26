import { useEffect, useRef, useState } from 'react';
import { isAxiosError } from 'axios';
import http from '../../api/http';
import './MlDemoV3.css';

const names = {popularity:'Phổ biến',content:'Nội dung',svd:'SVD',hybrid:'Hybrid V3'};
const columns = {precision:'Precision',recall:'Recall',ndcg:'NDCG',hitRate:'Hit Rate',coverage:'Coverage'};
const events={VIEW:'Xem',CLICK:'Nhấp',FAVORITE:'Yêu thích',UNFAVORITE:'Bỏ thích',BOOKING:'Đặt phòng',REVIEW:'Đánh giá'};
type Metric=keyof typeof columns;
type Counts=Partial<Record<keyof typeof events,number>>;
type Snapshot={count:number;extra:boolean;version:string};
type Hotel={name:string;price:number;photo:string|null;province:number;amenities:number[]};
type Row={index:number;score:number;content:number;cosine:number|null;seen:boolean};
type Profile={place:number;budget:number;amenities:number[];top:Row[];events:Counts};
type Demo={
  source:'synthetic';users:number;catalogHotels:number;totalEvents:number;seed:number;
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
  if(row.cosine!==null&&r.alpha>0)reasons.push('Cosine SVD '+row.cosine.toFixed(4));
  if(row.cosine===null||r.alpha<1){
    if(p.place===h.province)reasons.push('Cùng khu vực thường quan tâm');
    if(Math.abs(h.price-p.budget)<=.25*p.budget)reasons.push('Giá trong khoảng ±25% mức thường xem');
    const common=p.amenities.filter(k=>h.amenities.includes(k));
    if(common.length)reasons.push(common.map(k=>r.features[k]).join(', '));
    reasons.push('Nội dung '+row.content.toFixed(2)+'/100');
    if(row.cosine===null)reasons.push('Thiếu vector, dùng nội dung');
  }
  return reasons.join(' · ');
}
function Guest({r,index,other,label,onChange}:{r:Demo;index:number;other:number;label:string;onChange:(i:number)=>void}){
 const p=r.profiles[index];
 return <article className="vnGuest">
   <label>Hồ sơ {label} <select value={index} onChange={e=>onChange(Number(e.target.value))}>
    {r.profiles.map((_,i)=><option key={i} disabled={other===i} value={i}>Khách {i+1}</option>)}</select></label>
   <h4>{r.places[p.place]} · {price(p.budget)}</h4>
   <small>Khu vực nổi bật và giá cơ bản trung bình có trọng số</small>
   <p>{p.amenities.map(a=>r.features[a]).join(' · ')||'Chưa có thông tin tiện nghi'}</p>
   <small>{stats(p.events)}</small>
   {p.top.map((row,i)=>{
    const h=r.hotels[row.index];
    return <div className="vnHotel" key={row.index}>
     <div className="vnPhoto">{h.photo&&<img loading="lazy" src={h.photo} alt="" referrerPolicy="no-referrer" onError={e=>{e.currentTarget.hidden=true;}}/>}<span>{i+1}</span></div>
     <div><strong>{h.name}</strong><small>{r.places[h.province]} · Từ {price(h.price)}</small>
      <b>{row.score.toFixed(2)} điểm</b> · {row.seen?'Đã tương tác':'Chưa tương tác'}
      <small>{reason(p,h,row,r)}</small></div>
    </div>
   })}
 </article>;
}
function Results({r}:{r:Demo}){
 const [a,setA]=useState(0),[b,setB]=useState(4),[metric,setMetric]=useState<Metric>('ndcg');
 const shared=r.profiles[a].top.filter(row=>r.profiles[b].top.some(x=>x.index===row.index)).length;
 const keys=Object.keys(names) as (keyof typeof names)[];
 const max=Math.max(.00001,...keys.map(k=>r.metrics[k][metric]));
 const cos=r.profiles.flatMap(p=>p.top.map(x=>x.cosine)).filter((x):x is number=>x!==null);
 return <>
 <h4>Kết quả kiểm tra Top 5 · Mẫu {r.seed}</h4>
 <p>{r.users} hồ sơ · {r.catalogHotels} khách sạn · {r.totalEvents.toLocaleString('vi-VN')} tương tác mô phỏng</p>
 <small>{stats(r.eventCounts)}</small>
 <p>Huấn luyện {r.trainEvents} · Xác thực {r.validationEvents} · Kiểm tra {r.testEvents} tương tác. Hồ sơ hợp lệ lần lượt ở hai tập sau là {r.validationUsers} và {r.evaluatedUsers}.</p>
 <label>Chỉ số <select value={metric} onChange={e=>setMetric(e.target.value as Metric)}>{Object.entries(columns).map(([key,value])=><option key={key} value={key}>{value}@5</option>)}</select></label>
 {keys.map(k=><div className="vnBar" key={k}><strong>{names[k]}</strong><div><div style={{width:r.metrics[k][metric]/max*100+'%'}}/></div><b>{percent(r.metrics[k][metric])}</b></div>)}
 <small>Thanh dài nhất ứng với giá trị cao nhất của chỉ số đang chọn.</small>
 <div className="vnScroll"><table><thead><tr><th>Phương pháp</th>{Object.values(columns).map(v=><th key={v}>{v}@5</th>)}</tr></thead>
 <tbody>{keys.map(k=><tr key={k}><th>{names[k]}</th>{(Object.keys(columns) as Metric[]).map(m=><td key={m}>{percent(r.metrics[k][m])}</td>)}</tr>)}</tbody></table></div>
 <p>Trên tập xác thực, hệ thống chọn SVD {r.dimensions} chiều và α = {r.alpha} theo NDCG@5. {r.alpha===1?'Khi có vector, chỉ điểm SVD được dùng.':r.alpha===0?'Chỉ dùng nội dung.':'Điểm SVD có trọng số '+percent(r.alpha)+', phần còn lại là nội dung.'}</p>
 <h4>So sánh hai hồ sơ sau khi học lại trên toàn bộ mẫu</h4>
 <p>Hai danh sách có {shared}/5 khách sạn chung. Đây là mức trùng lặp, không đo độ chính xác.</p>
 <small>{r.modelHotels}/107 khách sạn có vector. {cos.length>0&&('Cosine trong Top 5 của toàn bộ hồ sơ từ '+Math.min(...cos).toFixed(4)+' đến '+Math.max(...cos).toFixed(4)+'. '+percent(cos.filter(v=>v>=.99).length/cos.length)+' số cặp có cosine từ 0,99 trở lên.')} Điểm xếp hạng không phải xác suất đặt phòng.</small>
 <div className="vnPair"><Guest r={r} label="A" index={a} other={b} onChange={setA}/><Guest r={r} label="B" index={b} other={a} onChange={setB}/></div>
 <small>Điểm SVD = 50 × (cosine + 1). Nếu thiếu vector, dùng điểm nội dung. Mỗi tỉnh được ưu tiên tối đa 3 vị trí trước khi bổ sung. Thông tin giá và tiện nghi mô tả hoạt động giả lập.</small>
 </>;
}
export default function MlDemoV3(){
 const [snapshot,setSnapshot]=useState<Snapshot|null>(null);
 const [r,setR]=useState<Demo|null>(null),[users,setUsers]=useState(100);
 const [mode,setMode]=useState('fixed'),[seed,setSeed]=useState('42');
 const [message,setMessage]=useState(''),[stage,setStage]=useState(''),[seconds,setSeconds]=useState(0);
 const active=useRef<AbortController|null>(null);
 const busy=!!stage;
 useEffect(()=>{if(!busy)return;const timer=setInterval(()=>setSeconds(s=>s+1),1000);return ()=>clearInterval(timer)},[busy]);
 function reset(){
   active.current?.abort();active.current=null;setSnapshot(null);setR(null);setStage('');setSeconds(0);
   setUsers(100);setSeed('42');setMode('fixed');
   setMessage(busy?'Đã ngừng chờ. Máy chủ sẽ tự dọn khi tác vụ kết thúc.':'Đã xóa kết quả khỏi tab hiện tại.');
 }
 async function run(train:boolean){
   if(active.current)return;
   const c=new AbortController();active.current=c;
   setR(null);setMessage('');setSeconds(0);setStage('Đang kiểm tra danh mục');
   try{
     const {data:s}=await http.get<Snapshot>('/management/ml/demo-v3/catalog',{signal:c.signal,timeout:60000});
     if(c.signal.aborted)return;
     setSnapshot(s);
     if(!train||s.count!==107)return;
     const code=mode==='fixed'?Number(seed):crypto.getRandomValues(new Uint32Array(1))[0]>>>1;
     setStage('Đã đọc 107 khách sạn · Đang tạo tương tác, huấn luyện và đánh giá V3');
     const {data}=await http.post<Demo>('/management/ml/demo-v3',{version:s.version,users,seed:code},{signal:c.signal,timeout:145000});
     if(c.signal.aborted)return;
     if(data.source!=='synthetic'||data.hotels?.length!==107||data.profiles?.length!==users||data.version!==s.version)throw new Error();
     setR(data);setMessage('Hoàn tất. Máy chủ đã dọn dữ liệu huấn luyện tạm.');
   }catch(e){
     if(c.signal.aborted)return;
     const msg=isAxiosError(e)?e.response?.data?.message:null;
     setMessage(typeof msg==='string'?msg:'Không nhận được báo cáo. Kiểm tra kết nối và phiên bản dịch vụ.');
   }finally{if(active.current===c){active.current=null;setStage('');}}
 }
 useEffect(()=>{void run(false);return ()=>{active.current?.abort();active.current=null}},[]);
 return <section className="vnDemo">
  <h3>Mô phỏng V3 với danh mục khách sạn của website</h3>
  <p>Hành vi và hồ sơ đều được tạo giả lập. Chỉ đọc danh mục, không ghi Supabase và không kích hoạt mô hình. Chỉ số dùng để minh họa.</p>
  {snapshot&&<p><b>{snapshot.count}/107 khách sạn</b> {snapshot.extra?'· Chọn 107 cơ sở đủ điều kiện đầu tiên theo thứ tự gợi ý của website.':snapshot.count<107?'· Chưa đủ khách sạn có phòng hợp lệ. Không tự thêm cơ sở giả.':''} · Phiên bản danh mục {snapshot.version.slice(0,8)}</p>}
  <fieldset disabled={busy} className="vnControls"><label>Số hồ sơ <select value={users} onChange={e=>setUsers(Number(e.target.value))}>{[30,60,100,150,200].map(n=><option key={n}>{n}</option>)}</select></label>
   <label>Dữ liệu <select value={mode} onChange={e=>setMode(e.target.value)}><option value="fixed">Lặp lại theo mã mẫu</option><option value="random">Tạo mẫu mới mỗi lần</option></select></label>
   {mode==='fixed'&&<label>Mã mẫu <input type="number" min="0" max="2147483647" value={seed} onChange={e=>setSeed(e.target.value)}/></label>}
  </fieldset>
  <div className="vnActions">
   <button type="button" disabled={busy||snapshot?.count!==107||(mode==='fixed'&&(!/^\d+$/.test(seed)||Number(seed)>2147483647))} onClick={()=>void run(true)}>{r?'Huấn luyện lại':'Tạo dữ liệu và huấn luyện V3'}</button>
   <button type="button" disabled={busy} onClick={()=>void run(false)}>Tải lại danh mục</button>
   <button type="button" disabled={!r&&!busy} onClick={reset}>{busy?'Ngừng chờ và xóa':'Xóa dữ liệu mô phỏng'}</button>
  </div>
  {busy&&<progress aria-label="Đang xử lý"/>}
  <p role="status">{busy?stage+' · '+seconds+' giây':message}</p>
  {r&&<Results r={r}/>}
  <small>Tải lại danh mục, chạy lại, đổi tab quản trị hoặc tải lại trang sẽ xóa kết quả cũ. Cùng mã mẫu, số hồ sơ và danh mục giúp lặp lại thí nghiệm.</small>
 </section>
}
