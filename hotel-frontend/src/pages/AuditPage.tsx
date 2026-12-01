import './AuditPage.css';
import PmsHighlights from '../partner/components/PmsHighlights';
import { useEffect, useState } from 'react';
import { useAuthStore } from '../stores/auth.store';
import {
  BusinessHeading,
  BusinessPager,
  BusinessRangeFields,
  businessTime,
  defaultBusinessRange,
} from '../components/BusinessShared';
import { notifyPopup, PopupDialog } from '../components/RealtimeToast';
import { getAdminApiError } from '../admin/services/admin.service';
import {
  getBusinessAudits,
  type AuditEntry,
  type RangeQuery,
} from '../services/business.service';
import type { ApiPage } from '../services/experience.service';
export default function AuditPage() {
  const actor = useAuthStore((s) => s.user);
  const [draft, setDraft] = useState<RangeQuery>(defaultBusinessRange),
    [query, setQuery] = useState<RangeQuery>(defaultBusinessRange);
  const [action, setAction] = useState(''),
    [filter, setFilter] = useState(''),
    [page, setPage] = useState(1),
    [reload, setReload] = useState(0),
    [loading, setLoading] = useState(true);
  const [data, setData] = useState<(ApiPage<AuditEntry> & { note: string }) | null>(null),
    [selected, setSelected] = useState<AuditEntry | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setData(null);
    setSelected(null);
    void getBusinessAudits(
      { ...query, page, action: filter || undefined },
      controller.signal,
    )
      .then((value) => {
        if (!controller.signal.aborted) setData(value);
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted)
          notifyPopup(getAdminApiError(error), { kind: 'error' });
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [page, query, filter, reload, actor?.id]);
  return (
    <main className="biz-page voy-audit-page pms-page pms-audit">
      <BusinessHeading
        eyebrow="VOYNESTA · LỊCH SỬ HOẠT ĐỘNG"
        title="Nhật ký hệ thống"
        description="Tra cứu người thực hiện, thời điểm và nội dung thay đổi của nghiệp vụ trong phạm vi được cấp quyền."
      >
        <button disabled={loading} onClick={() => setReload((v) => v + 1)}>
          ↻ Làm mới
        </button>
      </BusinessHeading>
      <form
        className="biz-filters"
        onSubmit={(e) => {
          e.preventDefault();
          setPage(1);
          setQuery({ ...draft });
          setFilter(action.trim());
        }}
      >
        <BusinessRangeFields value={draft} onChange={setDraft} />
        <label>
          Loại thao tác
          <input
            value={action}
            maxLength={80}
            placeholder="VD: BOOKING, ROOM, USER…"
            onChange={(e) => setAction(e.target.value)}
          />
        </label>
        <button className="biz-primary" disabled={loading} type="submit">
          Tra cứu
        </button>
      </form>
      {data && <PmsHighlights busy={loading} label="Lịch sử vận hành" items={[
        { label: 'Sự kiện khớp bộ lọc', value: data.meta.total, detail: 'Tổng từ API' },
        { label: 'Sự kiện đang xem', value: data.data.length, detail: 'Trong trang hiện tại', tone: 'blue' },
        { label: 'Người thực hiện', value: new Set(data.data.map(r => r.actorName || 'Hệ thống')).size, detail: 'Trong trang hiện tại' },
        { label: 'Nhóm tài nguyên', value: new Set(data.data.map(r => r.entityType)).size, detail: 'Trong trang hiện tại', tone: 'amber' },
      ]} />}
      <section className="biz-panel">
        <div className="biz-panel-head">
          <h2>Lịch sử nghiệp vụ</h2>
          <span className="biz-badge">{data?.meta.total ?? '—'} sự kiện</span>
        </div>
        {loading ? (
          <div className="biz-empty" role="status">
            Đang tải nhật ký…
          </div>
        ) : !data?.data.length ? (
          <div className="biz-empty">Chưa có nhật ký phù hợp bộ lọc.</div>
        ) : (
          <div className="biz-table-wrap">
            <table className="biz-table">
              <thead>
                <tr>
                  <th>Thời điểm</th>
                  <th>Người thực hiện</th>
                  <th>Thao tác</th>
                  <th>Tài nguyên</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {data.data.map((row) => (
                  <tr key={row.id}>
                    <td>{businessTime(row.createdAt)}</td>
                    <td>
                      <strong>{row.actorName || 'Hệ thống'}</strong>
                    </td>
                    <td>
                      <span className="biz-audit-code">{row.action}</span>
                    </td>
                    <td>
                      <strong>{row.entityType}</strong>
                      <small>{row.entityId}</small>
                    </td>
                    <td>
                      <button onClick={() => setSelected(row)}>Xem thay đổi</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <BusinessPager meta={data?.meta ?? null} busy={loading} onPage={setPage} />
      </section>
      {data && <p className="biz-note">{data.note}</p>}
      {selected && (
        <PopupDialog title="Chi tiết thay đổi" onClose={() => setSelected(null)}>
          <div className="biz-page biz-dialog-surface">
            <dl className="biz-detail-list">
              <dt>Thời gian</dt>
              <dd>{businessTime(selected.createdAt)}</dd>
              <dt>Người thực hiện</dt>
              <dd>{selected.actorName || 'Hệ thống'}</dd>
              <dt>Thao tác</dt>
              <dd>{selected.action}</dd>
              <dt>Tài nguyên</dt>
              <dd>
                {selected.entityType} · {selected.entityId}
              </dd>
            </dl>
            <div className="biz-json-grid">
              <section>
                <h3>Trước thay đổi</h3>
                <pre>{JSON.stringify(selected.beforeData, null, 2)}</pre>
              </section>
              <section>
                <h3>Sau thay đổi</h3>
                <pre>{JSON.stringify(selected.afterData, null, 2)}</pre>
              </section>
            </div>
            <div className="biz-actions">
              <button onClick={() => setSelected(null)}>Đóng</button>
            </div>
          </div>
        </PopupDialog>
      )}
    </main>
  );
}