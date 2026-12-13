import { useEffect, useState } from 'react';
import http from '../../api/http';

type Metric = 'precision' | 'recall' | 'ndcg' | 'hitRate' | 'coverage';
type Fold = { evaluatedUsers: number | null; candidateHotels: number | null; targetPairs: number | null; excluded: { seenPairs: number; coldUserPairs: number; coldItemPairs: number } };
type Params = { dimensions: number | null; alpha: number | null; ndcg: number | null };
type Report = { status: string; createdAt: string | null; totalEvents: number | null; users: number | null; hotels: number | null; uniquePairs: number | null; locations: number | null; trainEvents: number | null; validationEvents: number | null; testEvents: number | null; trainThrough: string | null; validationThrough: string | null; k: number | null; ratingThreshold: number | null; validation: Fold; test: Fold; bestSvd: Params; bestHybrid: Params; protocol: string | null; reason: string | null; metrics: Record<string, Record<Metric,number>> };
const metrics: [Metric,string][] = [['precision','Precision'],['recall','Recall'],['ndcg','NDCG'],['hitRate','Hit Rate'],['coverage','Coverage']];
const labels: Record<string,string> = { popularity:'Phổ biến',content:'Content-based (địa điểm)',svd:'SVD',hybrid:'Hybrid tối ưu' };
const fmt=(n:number|null|undefined)=>n==null?'—':n.toLocaleString('vi-VN');
const pct=(n:number|null|undefined)=>n==null?'—':`${(n*100).toFixed(2)}%`;
export default function MlPublicBenchmarkPanel({reload}:{reload:number}) {
  const [report,setReport]=useState<Report|null>(null);
  const [loading,setLoading]=useState(true);
  const [error,setError]=useState(false);
  const [metric,setMetric]=useState<Metric>('ndcg');
  useEffect(()=>{
    const c=new AbortController();setLoading(true);setError(false);setReport(null);
    void http.get<{report:Report|null}>('/management/ml/public-benchmark',{signal:c.signal}).then(({data})=>{if(!c.signal.aborted)setReport(data.report);}).catch(()=>{if(!c.signal.aborted)setError(true);}).finally(()=>{if(!c.signal.aborted)setLoading(false);});
    return ()=>c.abort();
  },[reload]);
  if(loading)return <p role="status">Đang tải báo cáo ViHoRec…</p>;
  if(error)return <p role="alert">Không đọc được báo cáo. Kiểm tra Backend và quyền ADMIN.</p>;
  if(!report)return <div className="ml-note">Chưa có báo cáo ViHoRec. Chạy public_benchmark.py trong hotel-ml rồi bấm Cập nhật.</div>;
  const rows=Object.entries(report.metrics);
  return <div className="ml-report" aria-label="Thực nghiệm ViHoRec">
    <h3>Thực nghiệm ViHoRec</h3>
    <p className="ml-muted">Dataset đánh giá khách sạn Việt Nam · <a href="https://huggingface.co/datasets/MinhDS/ViHoRec" target="_blank" rel="noreferrer">Nguồn dữ liệu</a></p>
    <div className="ml-note">Thực nghiệm offline trên dữ liệu công khai, không phải tương tác khách hàng Voynesta. Không dùng báo cáo này để kích hoạt mô hình trên website. ID người đánh giá có thể gộp người trùng tên. Không có giá phòng, tiện nghi hay lượt đặt phòng trong CSV.</div>
    <div className="ml-stats">{([['Đánh giá',report.totalEvents],['ID người đánh giá',report.users],['Khách sạn',report.hotels],['Cặp tương tác duy nhất',report.uniquePairs]] as const).map(([label,value])=><div key={label}><span>{label}</span><strong>{fmt(value)}</strong></div>)}</div>
    <p className="ml-muted">Train: {fmt(report.trainEvents)} · Validation: {fmt(report.validationEvents)} · Test: {fmt(report.testEvents)} · Nhãn tích cực: điểm ≥ {fmt(report.ratingThreshold)}/10.</p>
    <p className="ml-muted">Ngày cuối Train: {report.trainThrough ?? '—'} · Ngày cuối Validation: {report.validationThrough ?? '—'} · Báo cáo: {report.createdAt ? new Date(report.createdAt).toLocaleString('vi-VN') : '—'}</p>
    <div className="ml-stats">{([['Validation',report.validation],['Test',report.test]] as const).map(([name,f])=><div key={name}><span>{name}: ID hợp lệ</span><strong>{fmt(f.evaluatedUsers)}</strong><small>{fmt(f.candidateHotels)} khách sạn ứng viên · {fmt(f.targetPairs)} cặp mục tiêu</small><small>Loại cặp: đã đánh giá {fmt(f.excluded.seenPairs)}, người dùng mới {fmt(f.excluded.coldUserPairs)}, khách sạn mới {fmt(f.excluded.coldItemPairs)}</small></div>)}</div>
    {report.status!=='ok'||!rows.length ? <div className="ml-note">Chưa đủ điều kiện đánh giá.{report.reason&&<small>{report.reason}</small>}</div>:<>
      <p className="ml-muted">SVD: {fmt(report.bestSvd.dimensions)} chiều. Hybrid: {fmt(report.bestHybrid.dimensions)} chiều · α = {pct(report.bestHybrid.alpha)} · NDCG Validation: {pct(report.bestHybrid.ndcg)}.</p>
      {report.bestHybrid.alpha===1&&<p className="ml-note">Validation chọn α = 1, tức Hybrid suy biến thành SVD; không chứng minh kết hợp nội dung tốt hơn.</p>}
      {report.bestHybrid.alpha===0&&<p className="ml-note">Validation chọn α = 0, tức chỉ sử dụng điểm nội dung.</p>}
      <label className="ml-select">Chỉ số biểu đồ <select value={metric} onChange={e=>setMetric(e.target.value as Metric)}>{metrics.map(([key,label])=><option key={key} value={key}>{label}@{report.k ?? 'K'}</option>)}</select></label>
      <div className="ml-bars">{rows.map(([key,values])=><div className="ml-bar-row" key={key}><span>{labels[key]??key}</span><div className="ml-track"><div style={{width:`${values[metric]*100}%`}}/></div><strong>{pct(values[metric])}</strong></div>)}</div>
      <div className="ml-table-wrap"><table><thead><tr><th>Thuật toán</th>{metrics.map(([key,label])=><th key={key}>{label}@{report.k??'K'}</th>)}</tr></thead><tbody>{rows.map(([key,values])=><tr key={key}><td>{labels[key]??key}</td>{metrics.map(([m])=><td key={m}>{pct(values[m])}</td>)}</tr>)}</tbody></table></div>
      <p className="ml-muted">Coverage tính trên danh mục ứng viên có lịch sử tích cực. Không lựa chọn lại tham số theo Test.</p>
    </>}
    <details className="ml-protocol"><summary>Phương pháp và giới hạn thực nghiệm</summary><p>{report.protocol}</p><p>Điểm nội dung dựa trên địa điểm. Các khách sạn đồng điểm được xếp theo ID; các khách sạn từng được đánh giá bị loại khỏi danh sách gợi ý. Kết quả không đo hiệu quả đặt phòng.</p></details>
  </div>;
}
