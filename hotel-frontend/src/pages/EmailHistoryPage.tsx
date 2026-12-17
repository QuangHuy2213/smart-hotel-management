import PmsHighlights from '../partner/components/PmsHighlights';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { getAdminApiError } from '../admin/services/admin.service';
import { confirmPopup, notifyPopup, PopupDialog } from '../components/RealtimeToast';
import {
  experienceTime,
  getEmailPreview,
  getEmails,
  retryEmail,
  type ApiPage,
  type EmailDelivery,
} from '../services/experience.service';
import { useAuthStore } from '../stores/auth.store';
import '../styles/guest-experience.css';
import '../styles/customer-page-heading.css';
import './EmailHistoryPage.css';

const states: Record<string, string> = {
  PENDING: 'Trong hàng đợi',
  SENDING: 'Đang gửi',
  SENT: 'Đã gửi',
  PREVIEW: 'Chưa gửi (bản xem trước)',
  FAILED: 'Chưa gửi thành công',
  SKIPPED: 'Không gửi theo điều kiện hiện tại',
};
export default function EmailHistoryPage() {
  const user = useAuthStore((s) => s.user);
  const management = user?.role === 'STAFF' || user?.role === 'ADMIN';
  const customer = user?.role === 'CUSTOMER';
  const canRetry = user?.role === 'STAFF';
  const [response, setResponse] = useState<
    (ApiPage<EmailDelivery> & { mode: string; smtpRestricted?: boolean }) | null
  >(null);
  const [page, setPage] = useState(1);
  const [reload, setReload] = useState(0);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const [selected, setSelected] = useState('');
  const [preview, setPreview] = useState<Awaited<
    ReturnType<typeof getEmailPreview>
  > | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    void getEmails(page, controller.signal)
      .then((value) => {
        if (!controller.signal.aborted) {
          setResponse(value);
          if (management) setSelected(current =>
            value.data.some(row => row.id === current) ? current : value.data[0]?.id ?? '');
        }
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) {
          setResponse(null);
          notifyPopup(getAdminApiError(error), { kind: 'error' });
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [page, reload, user?.id, management]);
  const selectedStatus = response?.data.find(row => row.id === selected)?.status;
  const hasPending = response?.data.some(row => ['PENDING', 'SENDING'].includes(row.status)) ?? false;
  useEffect(() => {
    if (!hasPending || loading || response?.mode === 'off') return;
    const timer = window.setTimeout(() => setReload(v => v + 1), 6000);
    return () => window.clearTimeout(timer);
  }, [hasPending, loading, response?.mode, reload]);
  useEffect(() => {
    setPreview(null);
    if (!selected) { setPreviewLoading(false); return; }
    const controller = new AbortController();
    setPreviewLoading(true);
    void getEmailPreview(selected, controller.signal)
      .then((value) => {
        if (!controller.signal.aborted) setPreview(value);
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted)
          notifyPopup(getAdminApiError(error), { kind: 'error' });
      })
      .finally(() => {
        if (!controller.signal.aborted) setPreviewLoading(false);
      });
    return () => controller.abort();
  }, [selected, selectedStatus, user?.id]);
  async function retry(id: string) {
    if (!canRetry || lock.current || response?.mode === 'off') return;
    lock.current = true;
    setBusy(true);
    try {
      if (
        !(await confirmPopup(
          response?.mode === 'smtp'
            ? 'Đưa email này vào hàng đợi gửi lại cho khách hàng? Hãy xác nhận chưa gửi thành công để tránh gửi trùng.'
            : 'Bạn muốn tạo lại nội dung xem trước của email này?',
        ))
      )
        return;
      const result = await retryEmail(id);
      notifyPopup(result.message, { kind: 'success' });
      setReload((v) => v + 1);
    } catch (error: unknown) {
      notifyPopup(getAdminApiError(error), { kind: 'error' });
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  const previewBookingId = response?.data.find((row) => row.id === selected)?.bookingId;
  return (
    <main className={`gx-page pms-page pms-emails ${customer ? 'gx-page--customer voy-customer-page voy-emails-page' : ''}`}>
      <header className={`gx-heading${customer ? " vn-page-heading" : ""}`}>
        <div>
          
          <h1>
            {user?.role === 'CUSTOMER'
              ? 'Email giao dịch'
              : 'Theo dõi email giao dịch'}
          </h1>
          <p>Xác nhận đặt phòng, thanh toán, nhắc lịch nhận phòng và hóa đơn lưu trú.</p>
        </div>
        <div className="gx-actions">
          <button disabled={loading || busy} onClick={() => setReload((v) => v + 1)}>
            ↻ Làm mới
          </button>
          {user?.role === 'CUSTOMER' && <Link to="/account">Tùy chọn nhận email →</Link>}
        </div>
      </header>
      {(user?.role === 'STAFF' || user?.role === 'ADMIN') && <PmsHighlights busy={loading} label="Giao dịch email"
        items={[
          { label: 'Email theo trang lọc', value: response?.meta.total ?? '—', detail: 'Tổng từ API' },
          { label: 'Đã gửi', value: response?.data.filter(r => r.status === 'SENT').length ?? '—', detail: 'Trong trang hiện tại', tone: 'blue' },
          { label: 'Đang chờ gửi', value: response?.data.filter(r => ['PENDING','SENDING'].includes(r.status)).length ?? '—', detail: 'Trong trang hiện tại', tone: 'amber' },
          { label: 'Gửi thất bại', value: response?.data.filter(r => r.status === 'FAILED').length ?? '—', detail: 'Trong trang hiện tại', tone: 'red' },
        ]} />}
      {management && response?.mode === 'smtp' && response.smtpRestricted && (
        <p className="gx-info">Người nhận đang được giới hạn; email ngoài danh sách cho phép chỉ tạo bản xem trước.</p>
      )}
      {management && response?.mode === 'preview' && (
        <p className="gx-info">
          <strong>Chế độ xem trước:</strong> hệ thống tạo nội dung để demo tại local; chưa
          gửi email ra bên ngoài.
        </p>
      )}
      {management && response?.mode === 'off' && (
        <p className="gx-info">Hàng đợi email đang tạm dừng.</p>
      )}
      <div className={`pms-email-workspace ${management ? "mail-workspace-management" : ""}`}>
      <section className="pms-email-list">
      {loading ? (
        <p className="gx-empty" role="status">
          Đang tải email...
        </p>
      ) : !response ? (
        <p className="gx-empty">Chưa lấy được dữ liệu. Nhấn Làm mới để thử lại.</p>
      ) : !response.data.length ? (
        <div className="gx-empty">
          <span className="gx-empty-symbol">✉</span>
          <h2>Chưa có email giao dịch</h2>
          <p>
            Email sẽ được tạo khi phát sinh các sự kiện đặt phòng, thanh toán hoặc nhắc
            lịch mới.
          </p>
        </div>
      ) : (
        <section className="gx-list">
          {response.data.map((row) => (
            <article className={`gx-card gx-email-row ${selected === row.id ? "pms-email-selected" : ""}`} key={row.id}>
              <span className="gx-email-icon">✉</span>
              <div>
                <span title={row.status === 'SENT' ? 'Máy chủ thư đã tiếp nhận email; không xác nhận đã vào hộp thư.' : undefined} className={`gx-badge gx-badge--${row.status.toLowerCase()}`}>
                  {states[row.status] ?? row.status}
                </span>
                <h2>{row.subject || `Thông tin booking ${row.booking.code}`}</h2>
                <p className="gx-note">
                  {row.recipient}
                  {row.subject && !row.subject.includes(row.booking.code) && ` · ${row.booking.code}`}
                </p>
                <small>
                  {experienceTime(row.createdAt)}
                  {row.sentAt ? ` · Gửi lúc ${experienceTime(row.sentAt)}` : ''}
                </small>
                {row.lastError && management && <p className="gx-note">{row.lastError}</p>}
                {customer && row.status === 'FAILED' && (
                  <p className="gx-note mail-customer-error">{response.mode === 'off' ? 'Email chưa gửi được. Hệ thống đang tạm dừng gửi email.' : 'Email chưa gửi được. Nhân viên khách sạn có thể xử lý gửi lại khi cần.'}</p>
                )}
              </div>
              <div className="gx-actions">
                <button onClick={() => setSelected(row.id)}>Xem nội dung</button>
                {canRetry && response.mode !== 'off' && ['FAILED', 'PREVIEW'].includes(row.status) && (
                  <button disabled={busy} onClick={() => void retry(row.id)}>
                    {response.mode === 'smtp' ? 'Gửi lại' : 'Tạo lại bản xem trước'}
                  </button>
                )}
              </div>
            </article>
          ))}
        </section>
      )}
      {response && response.meta.totalPages > 1 && (
        <nav className="gx-pagination">
          <button
            disabled={busy || loading || page <= 1}
            onClick={() => setPage((v) => v - 1)}
          >
            Trước
          </button>
          <span>
            {page}/{response.meta.totalPages}
          </span>
          <button
            disabled={busy || loading || page >= response.meta.totalPages}
            onClick={() => setPage((v) => v + 1)}
          >
            Sau
          </button>
        </nav>
      )}
      </section>
      {management && <aside className="pms-email-reader">
        <header className="pms-reader-heading">
          <div><h2>{preview?.subject ?? 'Chọn email để xem'}</h2></div>
          <button type="button" disabled={!selected} onClick={() => setSelected('')}>Đóng</button>
        </header>
        {previewLoading ? <p role="status">Đang tải nội dung…</p> : !preview ? (
          <p className="pms-reader-placeholder">Chọn một email ở danh sách để xem nội dung và trạng thái gửi.</p>
        ) : <div className="pms-reader-body">
          <div className="mail-reader-meta"><p><strong>Đến:</strong> {preview.recipient}</p>
          <p><strong>Trạng thái:</strong> <span className={`gx-badge gx-badge--${preview.status.toLowerCase()}`}>{states[preview.status] ?? preview.status}</span></p>
          {preview.sentAt && <p><strong>Đã gửi:</strong> {experienceTime(preview.sentAt)}</p>}</div>
          {previewBookingId && <Link to={`/invoices/${encodeURIComponent(previewBookingId)}`}>
            Xem đặt phòng / chứng từ →
          </Link>}
          {preview.html ? <iframe className="gx-email-preview" title={preview.subject || 'Email giao dịch'}
            sandbox="" srcDoc={preview.html} /> : <p>Email chưa có nội dung xem trước.</p>}
        </div>}
      </aside>}
      </div>
      {selected && !management && (
        <PopupDialog title="Nội dung email giao dịch" onClose={() => setSelected('')}>
          <div className="gx-form">
            {previewLoading ? (
              <p role="status">Đang tải nội dung...</p>
            ) : !preview ? (
              <p>Chưa tải được email.</p>
            ) : (
              <>
                <p className="gx-note">
                  {preview.recipient} · {states[preview.status] ?? preview.status}
                </p>
                {previewBookingId && (
                  <Link to={`/invoices/${encodeURIComponent(previewBookingId)}`}>
                    Xem chi tiết đặt phòng và chứng từ →
                  </Link>
                )}
                {preview.html ? (
                  <iframe
                    className="gx-email-preview"
                    title={preview.subject || 'Email giao dịch'}
                    sandbox=""
                    srcDoc={preview.html}
                  />
                ) : (
                  <p>Nội dung sẽ được tạo khi hàng đợi xử lý email.</p>
                )}
              </>
            )}
          </div>
        </PopupDialog>
      )}
    </main>
  );
}