import { useEffect, useMemo, useState } from 'react';
import http from '../../api/http';
import './MlDataQualityPanel.css';

type Holdout = { events:number; users:number; targetPairs:number; outsideCatalogPairs:number; seenPairs:number; coldUsers:number };
type Hotel = { id:string; name:string; status:string; provinceCode:string; activeRoomTypes:number; eligible:boolean; reasons:string[]; events:number };
type Quality = { checkedAt:string; completedAt:string; windowStart:string; windowDays:number; eventLimit:number; catalogLimit:number; eventsTruncated:boolean; hotelListTruncated:boolean; catalogAtLimit:boolean; totalHotels:number; catalogHotels:number; eligibleCustomers:number; totalEvents:number; users:number; interactedHotels:number; positivePairs:number; outsideCatalogEvents:number; eventCounts:Record<string,number>; daily:{date:string;count:number}[]; trainEvents:number; validation:Holdout; test:Holdout; cutoff:string|null; testCutoff:string|null; checks:{key:string;actual:number;minimum:number;passed:boolean}[]; ready:boolean; hotels:Hotel[]; reasonCounts:Record<string,number>; statusCounts:Record<string,number> };
type History = { reports:{id:string;exportedAt:string|null;status:string;modelVersion:string|null;users:number|null;totalEvents:number|null;validationUsers:number|null;evaluatedUsers:number|null;reason:string|null;metrics:Record<string,Record<string,number>>}[];limit:number };
const reasons:Record<string,string>={NOT_ACTIVE:'Khách sạn chưa hoạt động',PARTNER_NOT_APPROVED:'Đối tác chưa được duyệt',NO_ACTIVE_ROOM_TYPE:'Thiếu hạng phòng hoạt động',NO_ELIGIBLE_ROOM:'Thiếu phòng đủ điều kiện',NOT_IN_EXPORT:'Ngoài danh mục xuất / dữ liệu vừa thay đổi'};
const statuses:Record<string,string>={DRAFT:'Bản nháp',ACTIVE:'Hoạt động',INACTIVE:'Không hoạt động',SUSPENDED:'Tạm ngừng'};
const kinds:Record<string,string>={VIEW:'Xem',CLICK:'Nhấp',FAVORITE:'Yêu thích',UNFAVORITE:'Bỏ yêu thích',BOOKING:'Đặt phòng',REVIEW:'Đánh giá'};
const checks:Record<string,string>={catalog:'Khách sạn ứng viên',partitions:'Tập thời gian không rỗng',train_users:'Train: người dùng có trọng số',train_hotels:'Train: khách sạn có trọng số',train_pairs:'Train: cặp có trọng số',refit_users:'Train + Validation: người dùng',refit_hotels:'Train + Validation: khách sạn',refit_pairs:'Train + Validation: cặp',full_users:'Toàn bộ: người dùng',full_hotels:'Toàn bộ: khách sạn',full_pairs:'Toàn bộ: cặp',validation:'Validation: người dùng hợp lệ',test:'Test: người dùng hợp lệ'};
const num=(n:number|null|undefined)=>n==null?'—':n.toLocaleString('vi-VN');
const date=(s:string|null)=>s?new Date(s).toLocaleString('vi-VN',{timeZone:'Asia/Ho_Chi_Minh'}):'—';
const norm=(s:string)=>s.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/đ/g,'d').trim();
const pageSize=10;
function HoldoutCard({title,value}:{title:string;value:Holdout}) {
  return <article className="mlq-holdout"><h4>{title}</h4><strong>{num(value.users)} / 10</strong><p>Người dùng hợp lệ (ngưỡng dự án)</p><dl><dt>Sự kiện</dt><dd>{num(value.events)}</dd><dt>Cặp mục tiêu mới</dt><dd>{num(value.targetPairs)}</dd><dt>Cặp đã có lịch sử</dt><dd>{num(value.seenPairs)}</dd><dt>Cặp ngoài danh mục</dt><dd>{num(value.outsideCatalogPairs)}</dd><dt>Người dùng thiếu lịch sử phù hợp</dt><dd>{num(value.coldUsers)}</dd></dl></article>;
}
export default function MlDataQualityPanel({reload,section='quality'}:{reload:number;section?:'quality'|'catalog'|'history'}) {
  const [quality,setQuality]=useState<Quality|null>(null);
  const [history,setHistory]=useState<History|null>(null);
  const [error,setError]=useState(''); const [historyError,setHistoryError]=useState(false);
  const [loading,setLoading]=useState(true);
  const [search,setSearch]=useState(''); const [filter,setFilter]=useState('all'); const [page,setPage]=useState(1);
  useEffect(()=>{
    const abort=new AbortController(); setLoading(true);setError('');setHistoryError(false);
    setQuality(null);setHistory(null);
    if (section !== 'history') void http.get<Quality>('/management/ml/data-quality',{signal:abort.signal}).then(({data})=>{if(!abort.signal.aborted)setQuality(data);}).catch(()=>{if(!abort.signal.aborted)setError('Không đọc được dữ liệu hiện tại. Kiểm tra Backend, Supabase và quyền ADMIN.');}).finally(()=>{if(!abort.signal.aborted)setLoading(false);});
    if (section === 'history') void http.get<History>('/management/ml/history',{signal:abort.signal}).then(({data})=>{if(!abort.signal.aborted)setHistory(data);}).catch(()=>{if(!abort.signal.aborted)setHistoryError(true);});
    return ()=>abort.abort();
  },[reload,section]);
  const hotels=useMemo(()=> (quality?.hotels??[]).filter(h=>(!search||norm(h.name).includes(norm(search)))&&(filter==='all'||(filter==='eligible'&&h.eligible)||(filter==='excluded'&&!h.eligible)||h.reasons.includes(filter))),[quality,search,filter]);
  const pages=Math.max(1,Math.ceil(hotels.length/pageSize)); const current=Math.min(page,pages);
  const totals=quality?[['Khách sạn trong hệ thống',quality.totalHotels],['Khách sạn trong danh mục ML',quality.catalogHotels],['CUSTOMER đủ điều kiện thu thập',quality.eligibleCustomers],['Người dùng đã tương tác',quality.users],['Lượt tương tác được đọc',quality.totalEvents],['Khách sạn có tương tác',quality.interactedHotels],['Cặp có trọng số dương',quality.positivePairs],['Tương tác ngoài danh mục ML',quality.outsideCatalogEvents]] as const:[];
  return <div className="mlq-panel">
    <header className="mlq-heading"><div><h3>{section==='catalog'?'Danh mục khách sạn':section==='history'?'Lịch sử đánh giá V3':'Chất lượng dữ liệu'}</h3><p>{section==='history'?'Theo dõi các lần đánh giá dữ liệu thật.':section==='catalog'?'Kiểm tra điều kiện tham gia danh mục gợi ý và lý do bị loại.':'Kiểm tra trực tiếp Supabase theo đúng bộ lọc xuất dữ liệu V3, không huấn luyện hoặc sửa database.'}</p></div></header>
    {section!=='history'&&loading&&<p role="status">Đang đọc dữ liệu thực tế…</p>}
    {error&&<p className="mlq-warning" role="alert">{error}</p>}
    {quality&&section==='quality'&&<>
      <div className={quality.ready?'mlq-good':'mlq-warning'}><strong>{quality.ready?'Đạt điều kiện sơ bộ để thử huấn luyện V3':'Chưa đạt điều kiện dữ liệu V3'}</strong><p>{quality.ready?'Hãy chạy pipeline Python để kiểm tra kết quả fit, đánh giá và điều kiện kích hoạt. Đây không phải kết quả độ chính xác.':'Bổ sung danh mục phòng hợp lệ và hành vi thật; không giảm ngưỡng hoặc tự kích hoạt mô hình.'}</p></div>
      <p className="ml-muted">Mốc dữ liệu: {date(quality.checkedAt)} · Cửa sổ {quality.windowDays} ngày từ {date(quality.windowStart)} · Giờ Việt Nam · Bộ nhớ đệm tối đa 30 giây. Các truy vấn đọc riêng, không cùng snapshot transaction.</p>
      {(quality.eventsTruncated||quality.catalogAtLimit||quality.hotelListTruncated)&&<p className="mlq-warning">{quality.eventsTruncated&&`Chỉ đọc ${num(quality.eventLimit)} sự kiện mới nhất. `}{quality.catalogAtLimit&&`Danh mục đạt giới hạn ${num(quality.catalogLimit)} khách sạn. `}{quality.hotelListTruncated&&'Danh sách chi tiết giới hạn 5.000 khách sạn; thống kê lý do/trạng thái chỉ tính trên danh sách này.'}</p>}
      <div className="mlq-stats">{totals.map(([label,n])=><article key={label}><span>{label}</span><strong>{num(n)}</strong></article>)}</div>
      <h4>Điều kiện sẵn sàng</h4><div className="mlq-checks">{quality.checks.map(c=><div key={c.key}><span>{checks[c.key]??c.key}</span><strong className={c.passed?'mlq-pass':'mlq-fail'}>{num(c.actual)} / {num(c.minimum)} · {c.passed?'Đạt':'Thiếu'}</strong></div>)}</div>
      <p className="ml-muted">Train: {num(quality.trainEvents)} sự kiện · mốc Validation: {date(quality.cutoff)} · mốc Test: {date(quality.testCutoff)}. Chia toàn cục 70/15/15, sự kiện trùng thời điểm không tách nhau.</p>
      <div className="mlq-two"><HoldoutCard title="Validation" value={quality.validation}/><HoldoutCard title="Test" value={quality.test}/></div>
      <p className="ml-muted">Mục tiêu đánh giá là khách sạn mới đối với hồ sơ trọng số của người dùng, có BOOKING, REVIEW hoặc FAVORITE cuối kỳ; lượt xem đơn thuần không phải nhãn đánh giá. Các nhóm loại trừ không phải số người dùng duy nhất cộng dồn.</p>
      <div className="mlq-two"><article className="mlq-card"><h4>Hành vi trong dữ liệu xuất</h4>{Object.entries(quality.eventCounts).map(([key,n])=><div className="mlq-bar" key={key}><span>{kinds[key]??key}</span><div><i style={{width:`${quality.totalEvents?n/quality.totalEvents*100:0}%`}}/></div><strong>{num(n)}</strong></div>)}</article><article className="mlq-card"><h4>Trạng thái và lý do bị loại</h4>{Object.entries(quality.statusCounts).map(([key,n])=><div className="mlq-line" key={key}><span>{statuses[key]??key}</span><strong>{num(n)}</strong></div>)}<hr/>{Object.entries(quality.reasonCounts).map(([key,n])=><div className="mlq-line" key={key}><span>{reasons[key]??key}</span><strong>{num(n)}</strong></div>)}<p className="ml-muted">Một khách sạn có thể có nhiều lý do, không cộng các dòng thành tổng.</p></article></div>
      <details className="mlq-card"><summary>Hoạt động theo ngày (tối đa 180 ngày)</summary>{quality.daily.length===0?<p>Chưa có tương tác.</p>:<div className="mlq-days">{quality.daily.map(d=><div className="mlq-line" key={d.date}><span>{d.date}</span><strong>{num(d.count)}</strong></div>)}</div>}</details>
    </>}
    {quality&&section==='catalog'&&<>
      <div className="mlq-stats">{[['Tổng khách sạn',quality.totalHotels],['Đủ điều kiện ML',quality.catalogHotels],['Khách sạn có tương tác',quality.interactedHotels],['Tương tác ngoài danh mục',quality.outsideCatalogEvents]].map(([label,n])=><article key={label}><span>{label}</span><strong>{num(n as number)}</strong></article>)}</div>
      <p className="ml-muted">Mốc dữ liệu: {date(quality.checkedAt)} · Giờ Việt Nam.</p>
      {(quality.hotelListTruncated||quality.catalogAtLimit)&&<p className="mlq-warning">{quality.hotelListTruncated?'Danh sách chi tiết giới hạn 5.000 khách sạn. ':''}{quality.catalogAtLimit?`Danh mục đạt giới hạn ${num(quality.catalogLimit)} khách sạn.`:''}</p>}
      <div className="mlq-filters"><label>Tìm theo tên<input value={search} onChange={e=>{setSearch(e.target.value);setPage(1);}} placeholder="Nhập tên có dấu hoặc không dấu"/></label><label>Điều kiện<select value={filter} onChange={e=>{setFilter(e.target.value);setPage(1);}}><option value="all">Tất cả</option><option value="eligible">Đủ điều kiện</option><option value="excluded">Chưa đủ điều kiện</option>{Object.entries(reasons).map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></label></div>
      <div className="ml-table-wrap"><table><thead><tr><th>Khách sạn</th><th>Trạng thái</th><th>Hạng phòng hoạt động</th><th>Tương tác</th><th>Điều kiện ML</th></tr></thead><tbody>{hotels.slice((current-1)*pageSize,current*pageSize).map(h=><tr key={h.id}><td>{h.name}</td><td>{statuses[h.status]??h.status}</td><td>{num(h.activeRoomTypes)}</td><td>{num(h.events)}</td><td className="mlq-reasons">{h.eligible?<span className="mlq-pass">Đủ điều kiện</span>:h.reasons.map(r=><span key={r}>{reasons[r]??r}</span>)}</td></tr>)}{!hotels.length&&<tr><td colSpan={5}>Không có khách sạn phù hợp.</td></tr>}</tbody></table></div>
      <div className="mlq-pager"><span>{num(hotels.length)} khách sạn · Trang {current}/{pages}</span><button type="button" disabled={current<=1} onClick={()=>setPage(current-1)}>Trước</button><button type="button" disabled={current>=pages} onClick={()=>setPage(current+1)}>Sau</button></div>
      <p className="ml-muted">Không tự kích hoạt khách sạn bản nháp. Hoàn thiện phòng, hạng phòng và phê duyệt qua chức năng quản lý hiện có. Đủ điều kiện ML không bảo đảm còn phòng ở mọi ngày.</p>
    </>}
    {section==='history'&&<><p className="ml-muted">30 báo cáo tổng hợp gần nhất từ lần chạy Python sau khi cài V3.1; lưu trên máy chạy Backend. Không phải lịch sử kích hoạt mô hình.</p>
    {historyError?<p role="alert">Không đọc được lịch sử.</p>:!history?<p>Đang tải lịch sử…</p>:!history.reports.length?<p>Chưa có lịch sử V3.1. Chạy lại retrain_v3.ps1 để lưu lần đánh giá đầu tiên.</p>:<div className="ml-table-wrap"><table><thead><tr><th>Mốc dữ liệu</th><th>Trạng thái</th><th>Người dùng</th><th>Tương tác</th><th>Validation / Test</th><th>NDCG Hybrid</th><th>Phiên bản / lý do</th></tr></thead><tbody>{history.reports.map(r=><tr key={r.id}><td>{date(r.exportedAt)}</td><td>{r.status==='ok'?'Đánh giá được':'Thiếu dữ liệu'}</td><td>{num(r.users)}</td><td>{num(r.totalEvents)}</td><td>{num(r.validationUsers)} / {num(r.evaluatedUsers)}</td><td>{typeof r.metrics.hybrid?.ndcg==='number'?`${(r.metrics.hybrid.ndcg*100).toFixed(2)}%`:'—'}</td><td className="mlq-reasons">{r.modelVersion??r.reason??'—'}</td></tr>)}</tbody></table></div>}
    </>}
  </div>;
}
