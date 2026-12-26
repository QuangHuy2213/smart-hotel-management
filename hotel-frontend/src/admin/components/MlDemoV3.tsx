import { useEffect, useRef, useState } from 'react';
import { isAxiosError } from 'axios';
import http from '../../api/http';
import './MlDemoV3.css';

const names = {popularity:'Phổ biến',content:'Nội dung',svd:'SVD',hybrid:'Hybrid V3'};
const columns = {precision:'Precision',recall:'Recall',ndcg:'NDCG',hitRate:'Hit Rate',coverage:'Coverage'};
type Demo = {
  source:'synthetic'; users:number; catalogHotels:number; totalEvents:number;
  trainEvents:number; validationEvents:number; testEvents:number; validationUsers:number;
  evaluatedUsers:number; dimensions:number; alpha:number;
  metrics:Record<keyof typeof names,Record<keyof typeof columns,number>>;
  profiles:[string,number,number|null,number][][];
};
const percent=(v:number)=>(100*v).toFixed(2)+'%';
export default function MlDemoV3(){
  const [result,setResult]=useState<Demo|null>(null);
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState('');
  const [index,setIndex]=useState(0);
  const request=useRef<AbortController|null>(null);
  useEffect(()=>()=>{request.current?.abort();request.current=null;},[]);
  function clear(){
    request.current?.abort();request.current=null;
    setBusy(false);setResult(null);setIndex(0);
    setMessage(busy?'Đã ngừng chờ. Tác vụ đang chạy sẽ tự dọn dữ liệu khi kết thúc.':'Đã xóa kết quả mô phỏng khỏi phiên này.');
  }
  async function train(){
    if(request.current)return;
    const c=new AbortController();request.current=c;
    setBusy(true);setMessage('');
    try{
      const {data}=await http.post<Demo>('/management/ml/demo-v3',{}, {signal:c.signal,timeout:140000});
      if(c.signal.aborted)return;
      if(data?.source!=='synthetic'||!data.profiles?.length)throw new Error();
      setResult(data);setIndex(0);
    }catch(e){
      if(c.signal.aborted)return;
      const msg=isAxiosError(e)?e.response?.data?.message:null;
      setMessage(typeof msg==='string'?msg:'Không nhận được báo cáo. Kiểm tra kết nối và phiên bản backend, sau đó thử lại.');
    }finally{if(request.current===c){request.current=null;setBusy(false);}}
  }
  const r=result;
  return <section className="vnDemo" aria-label="Huấn luyện V3 mô phỏng">
    <h3>Huấn luyện V3 trên dữ liệu mô phỏng</h3>
    <p>60 hồ sơ, 72 khách sạn và 2.400 tương tác giả lập. Mỗi lần chạy dùng cùng mẫu để tiện so sánh. Không ghi Supabase, không thay mô hình đang chạy.</p>
    <div className="vnActions">
      <button type="button" onClick={train} disabled={busy}>{busy?'Đang huấn luyện…':r?'Huấn luyện lại':'Tạo dữ liệu và huấn luyện V3'}</button>
      <button type="button" onClick={clear} disabled={!busy&&!r}>{busy?'Ngừng chờ và xóa':'Xóa dữ liệu mô phỏng'}</button>
    </div>
    <p role="status">{busy?'Đang chờ dịch vụ ML tạo mẫu, chọn tham số và đánh giá. Hãy giữ tab này mở.':message}</p>
    {r&&<>
      <h4>Kết quả kiểm tra · Top 5</h4>
      <p>Huấn luyện {r.trainEvents} · Xác thực {r.validationEvents} · Kiểm tra {r.testEvents} tương tác. Có {r.validationUsers} hồ sơ xác thực và {r.evaluatedUsers} hồ sơ kiểm tra hợp lệ.</p>
      <div className="vnScroll"><table><thead><tr><th>Thuật toán</th>{Object.values(columns).map(v=><th key={v}>{v}@5</th>)}</tr></thead>
      <tbody>{(Object.keys(names) as (keyof typeof names)[]).map(k=><tr key={k}><th>{names[k]}</th>{(Object.keys(columns) as (keyof typeof columns)[]).map(m=><td key={m}>{percent(r.metrics[k][m])}</td>)}</tr>)}</tbody></table></div>
      <p>SVD {r.dimensions} chiều · α = {r.alpha}. {r.alpha===1?'Chỉ dùng SVD khi có vector.':r.alpha===0?'Chỉ dùng điểm nội dung.':'Kết hợp điểm nội dung và độ tương đồng SVD.'} Mẫu có sẵn hành vi mục tiêu theo kịch bản. Các chỉ số chỉ minh họa quá trình huấn luyện.</p>
      <h4>Gợi ý sau khi học lại trên toàn bộ mẫu</h4>
      <label>Hồ sơ mô phỏng <select value={index} onChange={e=>setIndex(Number(e.target.value))}>{r.profiles.map((_,i)=><option key={i} value={i}>Khách {i+1}</option>)}</select></label>
      <div className="vnScroll"><table><thead><tr><th>Khách sạn mô phỏng</th><th>Nội dung /100</th><th>Cosine SVD</th><th>Điểm cuối</th></tr></thead>
      <tbody>{r.profiles[index].map(([hotel,content,cosine,score],i)=><tr key={hotel}><th>{i+1}. {hotel}</th><td>{content.toFixed(2)}</td><td>{cosine?.toFixed(3)??'—'}</td><td>{score.toFixed(2)}</td></tr>)}</tbody></table></div>
    </>}
    <small>Máy chủ tự dọn dữ liệu và mô hình tạm. Kết quả chỉ hiện ở đây cho tới khi bạn xóa, tải lại trang hoặc đổi tab quản trị.</small>
  </section>;
}
