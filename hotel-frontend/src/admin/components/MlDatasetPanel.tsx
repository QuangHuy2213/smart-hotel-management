import { useEffect, useState } from 'react';
import http from '../../api/http';

type DatasetReport = {
  createdAt: string | null;
  totalEvents: number | null;
  users: number | null;
  hotels: number | null;
  trainEvents: number | null;
  validationEvents: number | null;
  testEvents: number | null;
  ratingThreshold: number | null;
};
const fmt = (n: number | null | undefined) => n == null ? '—' : n.toLocaleString('vi-VN');

export default function MlDatasetPanel({ reload, onOpen }: {
  reload: number;
  onOpen: (tab: 'quality' | 'demo' | 'public') => void;
}) {
  const [report, setReport] = useState<DatasetReport | null>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  useEffect(() => {
    const controller = new AbortController();
    setReport(null);
    setStatus('loading');
    void http.get<{ report: DatasetReport | null }>('/management/ml/public-benchmark', { signal: controller.signal })
      .then(({ data }) => {
        if (!controller.signal.aborted) { setReport(data.report); setStatus('ready'); }
      }).catch(() => { if (!controller.signal.aborted) setStatus('error'); });
    return () => controller.abort();
  }, [reload]);
  return <section className="ml-dataset" aria-label="Dataset">
    <h3>Dataset Machine Learning</h3>
    <article className="ml-dataset-card">
      <div className="ml-dataset-heading"><h4>ViHoRec — dữ liệu công khai</h4>
        <a href="https://huggingface.co/datasets/MinhDS/ViHoRec" target="_blank" rel="noreferrer">Nguồn dataset</a></div>
      <p>Đánh giá khách sạn tại Việt Nam, dùng để thực nghiệm offline. Không phải hành vi khách hàng Voynesta và không dùng để kích hoạt mô hình.</p>
      {status === 'loading' && <p role="status">Đang tải thống kê dataset…</p>}
      {status === 'error' && <p role="alert">Không tải được báo cáo ViHoRec. Bấm Cập nhật để thử lại.</p>}
      {status === 'ready' && !report && <p className="ml-note">Chưa có báo cáo ViHoRec. Chạy public_benchmark.py để tạo thống kê.</p>}
      {report && <>
        <div className="ml-stats ml-dataset-stats">
          {([['Đánh giá', report.totalEvents], ['ID người đánh giá', report.users], ['Khách sạn', report.hotels]] as const).map(([label, value]) => <div key={label}><span>{label}</span><strong>{fmt(value)}</strong></div>)}
        </div>
        <small className="ml-muted">Theo báo cáo {report.createdAt ? new Date(report.createdAt).toLocaleString('vi-VN') : 'chưa ghi thời điểm'}. ID có thể gộp người trùng tên.</small>
        <div className="ml-dataset-split">
          {([['Train',report.trainEvents],['Validation',report.validationEvents],['Test',report.testEvents]] as const).map(([label,value])=><div key={label}><span>{label}</span><strong>{fmt(value)}</strong></div>)}
        </div>
        <p className="ml-muted">Chia theo thời gian. Nhãn tích cực: điểm ≥ {fmt(report.ratingThreshold)}/10.</p>
      </>}
      <details className="ml-protocol"><summary>Cấu trúc 3 tệp CSV</summary>
        <div className="ml-table-wrap"><table><thead><tr><th>Tệp nguồn</th><th>Các trường</th></tr></thead><tbody>
          <tr><td>hotels.csv.csv</td><td>hotel_id, name, location</td></tr>
          <tr><td>users.csv.csv</td><td>user_id, n_interactions</td></tr>
          <tr><td>interactions.csv.csv</td><td>user_id, hotel_id, rating, date, source</td></tr>
        </tbody></table></div>
        <p className="ml-muted">Thư mục: hotel-ml/data/public/ViHoRec. CSV không chứa giá phòng, tiện nghi hay lượt đặt phòng.</p>
      </details>
      <button type="button" onClick={() => onOpen('public')}>Xem đánh giá ViHoRec</button>
    </article>
    <div className="ml-dataset-sources">
      <article className="ml-dataset-card"><h4>Supabase — dữ liệu thật</h4><p>Lịch sử xem, nhấp, yêu thích, đặt phòng và đánh giá trên Voynesta. Dùng để kiểm tra điều kiện huấn luyện mô hình thực tế.</p><button type="button" onClick={() => onOpen('quality')}>Xem chất lượng dữ liệu</button></article>
      <article className="ml-dataset-card"><h4>Synthetic V3 — dữ liệu giả lập</h4><p>Tạo hành vi giả lập trên 107 khách sạn đủ điều kiện từ danh mục website. Chỉ minh họa quy trình, không thay đổi dữ liệu thật.</p><button type="button" onClick={() => onOpen('demo')}>Chạy mô phỏng</button></article>
    </div>
  </section>;
}
