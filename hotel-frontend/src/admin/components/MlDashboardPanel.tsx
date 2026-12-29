import MlDatasetPanel from './MlDatasetPanel';
import MlDemoV3 from './MlDemoV3';
import { useEffect, useState } from 'react';
import http from '../../api/http';
import './MlDashboardPanel.css';
import MlDataQualityPanel from './MlDataQualityPanel';
import MlPublicBenchmarkPanel from './MlPublicBenchmarkPanel';
import MlFinalPanel from './MlFinalPanel';

type Metric = 'precision' | 'recall' | 'ndcg' | 'hitRate' | 'coverage';
type Report = {
  schemaVersion: number | null; validationEvents: number | null; validationUsers: number | null; catalogHotels: number | null; minimumEvaluatedUsers: number | null; modelHotels: number | null; alpha: number | null; validationNdcg: number | null; seenTargetPairsExcluded: number | null; targetPairs: number | null; exportedAt: string | null; truncated: boolean;
  source: 'database' | 'synthetic'; status: string; trainingStatus: string | null;
  modelVersion: string | null; totalEvents: number | null; users: number | null;
  hotels: number | null; positivePairs: number | null; dimensions: number | null;
  trainEvents: number | null; testEvents: number | null; evaluatedUsers: number | null;
  k: number | null; coldUsersExcluded: number | null; coldItemPairsExcluded: number | null;
  reason: string | null; protocol: string | null; cutoff: string | null;
  metrics: Record<string, Record<Metric, number>>;
};
type Status = { enabled: boolean; model: { version: string; dimensions: number; hotels: number; alpha: number | null } | null;
  report: Report | null; reportMatchesModel: boolean; realV3: Report | null; v3MatchesModel: boolean };
const ALGORITHMS: Record<string,string> = { popularity: 'Phổ biến', content: 'Content-based', svd: 'SVD', hybrid: 'Hybrid (thực nghiệm)' };
const METRICS: [Metric,string][] = [['precision','Precision'],['recall','Recall'],['ndcg','NDCG'],['hitRate','Hit Rate'],['coverage','Coverage']];
const fmt = (n: number | null | undefined) => n == null ? '—' : n.toLocaleString('vi-VN');
type MlTab = 'dataset'|'quality'|'catalog'|'v3'|'public'|'history'|'active'|'train'|'versions'|'advanced'|'match'|'preview'|'demo';
const SECTIONS: { label: string; options: { id: MlTab; label: string }[] }[] = [
  { label: 'Dataset', options: [
    { id: 'dataset', label: 'Tổng quan dataset' },
    { id: 'quality', label: 'Chất lượng dữ liệu' },
    { id: 'catalog', label: 'Danh mục khách sạn' },
  ] },
  { label: 'Huấn luyện', options: [
    { id: 'demo', label: 'Mô phỏng V3 (dữ liệu giả lập)' },
    { id: 'train', label: 'Huấn luyện dữ liệu thật' },
    { id: 'versions', label: 'Quản lý phiên bản' },
    { id: 'active', label: 'Mô hình đang nạp' },
  ] },
  { label: 'Đánh giá', options: [
    { id: 'v3', label: 'Đánh giá V3 (dữ liệu thật)' },
    { id: 'public', label: 'Benchmark công khai ViHoRec' },
    { id: 'advanced', label: 'Đánh giá mở rộng' },
    { id: 'history', label: 'Lịch sử đánh giá' },
    { id: 'match', label: 'Đối chiếu danh mục' },
  ] },
  { label: 'Cá nhân hóa', options: [
    { id: 'preview', label: 'Kiểm thử cá nhân hóa thực tế' },
  ] },
];

function ReportView({ report }: { report: Report }) {
  const [metric,setMetric] = useState<Metric>('ndcg');
  const rows = Object.entries(report.metrics);
  const metrics = METRICS.filter(([key]) => key !== 'coverage' || report.schemaVersion === 3);
  const activeMetric = metrics.some(([key]) => key === metric) ? metric : 'ndcg';
  const percent = (v: number | undefined) => typeof v === 'number' ? `${(v*100).toFixed(2)}%` : '—';
  const stats = [['Người dùng',report.users],['Khách sạn',report.hotels],['Lượt tương tác',report.totalEvents],['Cặp tương tác',report.positivePairs]] as const;
  return <div className="ml-report">
    <div className="ml-stats">{stats.map(([label,value]) => <div key={label}><span>{label}</span><strong>{fmt(value)}</strong></div>)}</div>
    <p className="ml-muted">Train: {fmt(report.trainEvents)} · {report.schemaVersion === 3 && <>Validation: {fmt(report.validationEvents)} · </>}Test: {fmt(report.testEvents)} · Người dùng được đánh giá: {fmt(report.evaluatedUsers)}</p>
    {report.schemaVersion === 3 && <><p className="ml-muted">Danh mục: {fmt(report.catalogHotels)} khách sạn · Validation đủ điều kiện: {fmt(report.validationUsers)} · Ngưỡng mỗi tập: {fmt(report.minimumEvaluatedUsers)} người dùng.</p><p className="ml-muted">Trọng số SVD (α): {report.alpha == null ? '—' : percent(report.alpha)} · NDCG validation: {percent(report.validationNdcg ?? undefined)} · Số chiều SVD: {fmt(report.dimensions)}</p><p className="ml-muted">Mốc xuất: {report.exportedAt ? new Date(report.exportedAt).toLocaleString('vi-VN') : '—'} · Cặp mục tiêu test: {fmt(report.targetPairs)}{report.truncated ? ' · Đã giới hạn 100.000 sự kiện mới nhất.' : ''}</p></>}
    {report.status !== 'ok' || !rows.length ? <div className="ml-note">Chưa đủ dữ liệu để đánh giá. Không có chỉ số độ chính xác hợp lệ.{report.reason && <small>{report.reason}</small>}</div> : <>
      <label className="ml-select">Chỉ số biểu đồ <select value={activeMetric} onChange={e=>setMetric(e.target.value as Metric)}>{metrics.map(([key,label])=><option key={key} value={key}>{label}@{report.k ?? 'K'}</option>)}</select></label>
      <div className="ml-bars">{rows.map(([key,values])=><div className="ml-bar-row" key={key}><span>{ALGORITHMS[key] ?? key}</span><div className="ml-track"><div style={{width:`${(values[activeMetric] ?? 0)*100}%`}} /></div><strong>{percent(values[activeMetric])}</strong></div>)}</div>
      <div className="ml-table-wrap"><table><thead><tr><th>Thuật toán</th>{metrics.map(([key,label])=><th key={key}>{label}@{report.k ?? 'K'}</th>)}</tr></thead><tbody>{rows.map(([key,values])=><tr key={key}><td>{ALGORITHMS[key] ?? key}</td>{metrics.map(([m])=><td key={m}>{percent(values[m])}</td>)}</tr>)}</tbody></table></div>
    </>}
    <p className="ml-muted">Loại trừ người dùng mới: {fmt(report.coldUsersExcluded)} · Cặp ngoài danh mục/khách sạn mới: {fmt(report.coldItemPairsExcluded)}{report.schemaVersion === 3 && <> · Mục tiêu đã từng tương tác: {fmt(report.seenTargetPairsExcluded)}</>}</p>
    {report.protocol && <details className="ml-protocol"><summary>Phương pháp đánh giá</summary><p>{report.protocol}</p></details>}
  </div>;
}
export default function MlDashboardPanel({reload}: {reload:number}) {
  const [data,setData]=useState<Status|null>(null);
  const [loading,setLoading]=useState(true);
  const [error,setError]=useState(false);
  const [refresh,setRefresh]=useState(0);
  const [tab,setTab]=useState<MlTab>('dataset');
  const section = SECTIONS.find(item => item.options.some(option => option.id === tab)) ?? SECTIONS[0];
  useEffect(()=>{
    if (tab !== 'v3' && tab !== 'active') return;
    const controller=new AbortController(); setLoading(true); setError(false); setData(null);
    void http.get<Status>('/management/ml/status',{signal:controller.signal}).then(({data})=>{if(!controller.signal.aborted)setData(data);}).catch(()=>{if(!controller.signal.aborted)setError(true);}).finally(()=>{if(!controller.signal.aborted)setLoading(false);});
    return ()=>controller.abort();
  },[reload,refresh,tab]);
  const reportTab = tab === 'v3' || tab === 'active';
  return <section className="ml-dashboard" aria-label="Quản lý Machine Learning">
    <div className="ml-tabs ml-main-tabs" aria-label="Chức năng Machine Learning">
      {SECTIONS.map(item => (
        <button key={item.label} type="button" aria-pressed={section === item}
          onClick={() => { if (section !== item) setTab(item.options[0].id); }}>
          {item.label}
        </button>
      ))}
    </div>
    <div className="ml-compact-toolbar">
      {section.options.length > 1 ? (
        <label><span>Nội dung</span>
          <select aria-label="Nội dung Machine Learning" value={tab}
            onChange={event => {
              const next = section.options.find(option => option.id === event.target.value);
              if (next) setTab(next.id);
            }}>
            {section.options.map(option => <option key={option.id} value={option.id}>{option.label}</option>)}
          </select>
        </label>
      ) : <span className="ml-compact-context">Kiểm thử với hồ sơ khách hàng thật</span>}
      {tab !== 'demo' && tab !== 'preview' && <button type="button" onClick={()=>setRefresh(v=>v+1)} disabled={reportTab && loading}>Cập nhật</button>}
    </div>
    {reportTab && loading && <p role="status">Đang tải trạng thái mô hình…</p>}
    {reportTab && error && <p role="alert">Không tải được dữ liệu. Kiểm tra Backend và quyền ADMIN.</p>}
    {tab==='dataset' && <MlDatasetPanel reload={reload+refresh} onOpen={setTab}/>}
    {(tab==='quality'||tab==='catalog'||tab==='history') && <MlDataQualityPanel reload={reload+refresh} section={tab}/>}
    {tab==='demo' && <MlDemoV3/>}
    {tab==='public' && <MlPublicBenchmarkPanel reload={reload+refresh}/>}
    {(tab==='train'||tab==='advanced'||tab==='match'||tab==='versions'||tab==='preview') && <MlFinalPanel section={tab} reload={reload+refresh}/>}
    {data && reportTab && !loading && <>
      <div className="ml-model"><div><span>Trạng thái mô hình</span><strong>{!data.enabled?'Đã tắt':data.model?'Đã nạp mô hình SVD':'Đang dùng phương pháp dự phòng'}</strong></div><div><span>Phiên bản đang nạp</span><strong>{data.model?.version ?? '—'}</strong></div><div><span>Số khách sạn / chiều ẩn</span><strong>{fmt(data.model?.hotels)} / {fmt(data.model?.dimensions)}</strong></div></div>
      <p className="ml-muted">Mô hình đã nạp không đồng nghĩa mọi tài khoản đều dùng ML; cần đủ lịch sử và khách sạn tương ứng.{data.model?.alpha === 0 ? ' Trọng số SVD đang bằng 0: chỉ dùng điểm nội dung V3.' : ''}</p>
      {tab==='v3' ? <>
        <p className="ml-note">Chỉ sử dụng dữ liệu tương tác Supabase; đánh giá hồi cứu với danh mục khách sạn tại thời điểm xuất, không phải tồn phòng hoặc giá lịch sử. Kết quả test thuộc mô hình holdout, không phải mô hình fit lại toàn bộ dữ liệu.</p>
        {!data.realV3 ? <p>Chưa có báo cáo V3. Chạy retrain_v3.ps1 trong hotel-ml.</p> : <>
          <p className="ml-muted">{data.v3MatchesModel ? 'Ứng viên đã được nạp' : 'Báo cáo lần thử mới nhất; không phải xác nhận mô hình đang chạy'} · {data.realV3.modelVersion ?? 'Chưa có ứng viên'}</p>
          <ReportView key="v3" report={data.realV3}/>
        </>}
      </> : <>
        {!data.report ? <p className="ml-note">Chưa có báo cáo cho mô hình đang nạp.</p> : <>
          {!data.reportMatchesModel && <p className="ml-note">Báo cáo chưa khớp mô hình đang nạp.</p>}
          <p className="ml-muted">Phiên bản báo cáo: {data.report.modelVersion ?? '—'}</p>
          <ReportView key="active" report={data.report}/>
        </>}
      </>}
    </>}
  </section>;
}
