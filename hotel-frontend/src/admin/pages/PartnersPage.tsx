import { confirmPopup, PopupDialog, usePopupMessage } from '../../components/RealtimeToast';
import { useEffect, useState } from 'react';
import { useAuthStore } from '../../stores/auth.store';
import { getAdminApiError } from '../services/admin.service';
import {
  decidePartner,
  getPartner,
  getPartners,
  PARTNER_LABELS,
  type AdminPartner,
  type PartnerDecision,
  type PartnerDetail,
  type PartnerStatus,
} from '../services/partner-admin.service';
import './FinancePage.css';
import './PartnersPage.css';

function safeUrl(value: string | null) {
  if (!value) return null;
  try {
    const url = new URL(value);
    return ['https:', 'http:'].includes(url.protocol) ? url.href : null;
  } catch {
    return null;
  }
}

export default function PartnersPage() {
  const user = useAuthStore((state) => state.user);
  if (user?.role !== 'ADMIN') {
    return <p role="alert">Chỉ ADMIN được quản lý đối tác.</p>;
  }
  return <PartnerView key={user.id} />;
}

function PartnerView() {
  const [input, setInput] = useState('');
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState<PartnerStatus | ''>('');
  const [page, setPage] = useState(1);
  const [pages, setPages] = useState(1);
  const [total, setTotal] = useState(0);
  const [rows, setRows] = useState<AdminPartner[]>([]);
  const [selected, setSelected] = useState('');
  const [detail, setDetail] = useState<PartnerDetail | null>(null);
  const [rate, setRate] = useState('10');
  const [reason, setReason] = useState('');
  const [reload, setReload] = useState(0);
  const [loading, setLoading] = useState(false);
  const [detailLoading, setDetailLoading] = useState(false);
  const [working, setWorking] = useState(false);
  const [, setError] = usePopupMessage('error');
  const [, setMessage] = usePopupMessage('success');
  const [counts, setCounts] = useState<(number | null)[]>([null, null, null, null]);
  useEffect(() => {
    const controller = new AbortController();
    setCounts([null, null, null, null]);
    void Promise.allSettled(([undefined, 'APPROVED', 'PENDING', 'SUSPENDED'] as const)
      .map((value) => getPartners({ page: 1, status: value }, controller.signal)))
      .then((results) => {
        if (!controller.signal.aborted) setCounts(results.map((result) =>
          result.status === 'fulfilled' ? result.value.meta.total : null));
      });
    return () => controller.abort();
  }, [reload]);


  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setRows([]);
    setError('');
    void getPartners(
      {
        page,
        search: search || undefined,
        status: status || undefined,
      },
      controller.signal,
    )
      .then((data) => {
        if (controller.signal.aborted) return;
        setRows(data.data);
        setTotal(data.meta.total);
        const last = Math.max(1, data.meta.totalPages);
        setPages(last);
        if (page > last) setPage(last);
      })
      .catch((e: unknown) => {
        if (!controller.signal.aborted) setError(getAdminApiError(e));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [page, search, status, reload]);

  useEffect(() => {
    const controller = new AbortController();
    setDetail(null);
    setReason('');
    setDetailLoading(Boolean(selected));
    if (selected) {
      void getPartner(selected, controller.signal)
        .then((data) => {
          if (controller.signal.aborted) return;
          setDetail(data);
          setRate(String(data.commissionRate));
        })
        .catch((e: unknown) => {
          if (!controller.signal.aborted) setError(getAdminApiError(e));
        })
        .finally(() => {
          if (!controller.signal.aborted) setDetailLoading(false);
        });
    }
    return () => controller.abort();
  }, [selected, reload]);

  async function decide(action: PartnerDecision) {
    if (!detail || working) return;
    const body: { commissionRate?: number; reason?: string } = {};
    if (action === 'approve' || action === 'commission-rate') {
      const value = rate.trim();
      if (
        !/^\d{1,3}(?:\.\d{1,2})?$/.test(value) ||
        Number(value) > 100
      ) {
        setError('Hoa hồng từ 0 đến 100%, tối đa 2 số thập phân.');
        return;
      }
      body.commissionRate = Number(value);
    }
    if (action === 'reject' || action === 'suspend') {
      const value = reason.trim();
      if (value.length < 5 || value.length > 2000) {
        setError('Lý do phải có từ 5 đến 2000 ký tự.');
        return;
      }
      body.reason = value;
    }
    const labels: Record<PartnerDecision, string> = {
      approve: 'Duyệt đối tác',
      reject: 'Từ chối hồ sơ',
      suspend: 'Tạm ngưng đối tác',
      reactivate: 'Khôi phục đối tác',
      'commission-rate': 'Đổi tỷ lệ hoa hồng',
    };
    if (!(await confirmPopup(`${labels[action]}: ${detail.name}?`))) return;
    setWorking(true);
    setError('');
    setMessage('');
    try {
      const result = await decidePartner(detail.id, action, body);
      setMessage(result.message);
      setReload((value) => value + 1);
    } catch (e) {
      setError(getAdminApiError(e));
      setDetail(null);
    } finally {
      setWorking(false);
    }
  }

  const license = safeUrl(detail?.businessLicenseUrl ?? null);

  return (
    <main className="finance-page voy-partners-page pms-page">
      <header className="finance-heading">
        <div>
          
          <h1>Quản lý đối tác & thỏa thuận hợp tác</h1>
          <span>Duyệt hồ sơ và quản lý tỷ lệ hoa hồng.</span>
        </div>
        <button
          disabled={working || loading}
          onClick={() => setReload((value) => value + 1)}
        >
          Làm mới
        </button>
      </header>

      <section className="voy-partner-metrics" aria-label="Tổng quan đối tác">
        {['Tổng số đối tác', 'Đã được phê duyệt', 'Hồ sơ chờ duyệt', 'Đang tạm ngưng']
          .map((label, index) => <article key={label}>
            <span>{label}</span><strong>{counts[index] === null ? '—'
              : counts[index]!.toLocaleString('vi-VN')}</strong>
            <small>{['Toàn bộ mạng lưới', 'Đối tác đủ điều kiện hoạt động',
              'Cần xét duyệt hồ sơ', 'Theo dõi trạng thái hợp tác'][index]}</small>
          </article>)}
      </section>
      <nav className="voy-partner-tabs" aria-label="Lọc trạng thái đối tác">
        {([['', 'Tất cả'], ['PENDING', 'Chờ duyệt'], ['APPROVED', 'Đã duyệt'],
          ['SUSPENDED', 'Tạm ngưng'], ['REJECTED', 'Từ chối'], ['INACTIVE', 'Ngừng hoạt động']
        ] as const).map(([value, label]) => <button type="button" key={value}
          aria-pressed={status === value} disabled={working}
          onClick={() => { setStatus(value); setPage(1); }}>{label}</button>)}
      </nav>
      <form
        className="finance-filters"
        onSubmit={(e) => {
          e.preventDefault();
          setPage(1);
          setSearch(input.trim());
        }}
      >
        <label>
          Tìm đối tác
          <input
            value={input}
            maxLength={180}
            disabled={working}
            placeholder="Tên, mã đối tác, email, mã số thuế"
            onChange={(e) => setInput(e.target.value)}
          />
        </label>
        <label>
          Trạng thái
          <select
            value={status}
            disabled={working}
            onChange={(e) => {
              setPage(1);
              setStatus(e.target.value as PartnerStatus | '');
            }}
          >
            <option value="">Tất cả</option>
            {Object.entries(PARTNER_LABELS).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <button disabled={working} type="submit">
          Tìm kiếm
        </button>
      </form>

      
      
      {loading ? (
        <p role="status">Đang tải...</p>
      ) : (
        <p>{total} đối tác</p>
      )}

      <div className="finance-table-wrap">
        <table className="finance-table">
          <thead>
            <tr>
              <th>Đối tác & pháp nhân</th>
              <th>Quy mô</th><th>Mã số thuế</th>
              <th>Đại diện & liên hệ</th><th>Hoa hồng</th><th>Trạng thái</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id}>
                <td><div className="voy-partner-identity"><i aria-hidden="true">⌂</i>
                  <div><strong>{row.name}</strong><small>{row.legalName || row.code}</small>
                    {row.address && <small>{row.address}</small>}</div></div></td>
                <td><b>{row._count?.hotels ?? 0}</b><small>khách sạn</small></td>
                <td>{row.taxCode || 'Chưa cập nhật'}<small>{row.code}</small></td>
                <td><strong>{row.representativeName || row.email}</strong>
                  <small>{row.representativePhone || row.phone}</small><small>{row.email}</small></td>
                <td><b>{row.commissionRate}%</b></td>
                <td><span className={`voy-partner-status voy-partner-status--${row.status.toLowerCase()}`}>
                  {PARTNER_LABELS[row.status]}</span></td>
                <td>
                  <button
                    disabled={working}
                    onClick={() => {
                      setError('');
                      setMessage('');
                      if (selected === row.id)
                        setReload((value) => value + 1);
                      else setSelected(row.id);
                    }}
                  >
                    Xem hồ sơ
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {!loading && !rows.length && (
          <p className="finance-empty">Không có đối tác phù hợp.</p>
        )}
      </div>

      <nav
        className="finance-pagination"
        aria-label="Phân trang đối tác"
      >
        <button
          disabled={working || loading || page <= 1}
          onClick={() => setPage(page - 1)}
        >
          Trang trước
        </button>
        <span>
          {page} / {pages}
        </span>
        <button
          disabled={working || loading || page >= pages}
          onClick={() => setPage(page + 1)}
        >
          Trang sau
        </button>
      </nav>

      {detailLoading && <p role="status">Đang tải hồ sơ...</p>}
      {detail && (
        <PopupDialog title={`Hồ sơ đối tác · ${detail.name}`} busy={working}
          onClose={() => setSelected('')}>
        <section className="partner-detail voy-partner-detail">
          <div className="partner-profile-summary">
            <div><strong>{detail.code}</strong><span>{PARTNER_LABELS[detail.status]}</span></div>
            <div><small>Hoa hồng hiện tại</small><strong>{detail.commissionRate}%</strong></div>
            <div><small>Thành viên</small><strong>{detail.members.length}</strong></div>
            <div><small>Khách sạn</small><strong>{detail.hotels.length}</strong></div>
          </div>
          <h3>Thông tin liên hệ và pháp lý</h3>
          <div className="partner-info">
            <p>Tên pháp lý: {detail.legalName || '—'}</p>
            <p>Mã số thuế: {detail.taxCode || '—'}</p>
            <p>Email: {detail.email}</p>
            <p>Điện thoại: {detail.phone}</p>
            <p>Địa chỉ: {detail.address || '—'}</p>
            <p>Đại diện: {detail.representativeName || '—'}</p>
            <p>
              Điện thoại đại diện: {detail.representativePhone || '—'}
            </p>
            <p>Người duyệt: {detail.approvedBy?.fullName || '—'}</p>
          </div>
          {license && (
            <a href={license} target="_blank" rel="noreferrer">
              Xem giấy phép kinh doanh
            </a>
          )}
          {detail.rejectionReason && (
            <p className="finance-error">
              Lý do từ chối: {detail.rejectionReason}
            </p>
          )}

          <h3>Thiết lập hợp tác</h3>
          {['PENDING', 'APPROVED', 'SUSPENDED'].includes(
            detail.status,
          ) && (
            <div className="finance-filters">
              <label>
                Tỷ lệ hoa hồng (%)
                <input
                  type="number"
                  min="0"
                  max="100"
                  step="0.01"
                  disabled={working}
                  value={rate}
                  onChange={(e) => setRate(e.target.value)}
                />
              </label>
              {detail.status === 'PENDING' ? (
                <button
                  className="finance-primary"
                  disabled={working}
                  onClick={() => void decide('approve')}
                >
                  Duyệt đối tác
                </button>
              ) : (
                <button
                  disabled={working}
                  onClick={() => void decide('commission-rate')}
                >
                  Lưu tỷ lệ hoa hồng
                </button>
              )}
            </div>
          )}

          {['PENDING', 'APPROVED'].includes(detail.status) && (
            <details className="partner-decision">
              <summary>{detail.status === 'PENDING' ? 'Từ chối hồ sơ' : 'Tạm ngưng hợp tác'}</summary>
            <div className="finance-filters">
              <label>
                Lý do từ chối / tạm ngưng
                <textarea
                  rows={3}
                  maxLength={2000}
                  disabled={working}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                />
              </label>
              <button
                disabled={working}
                onClick={() =>
                  void decide(
                    detail.status === 'PENDING' ? 'reject' : 'suspend',
                  )
                }
              >
                {detail.status === 'PENDING' ? 'Từ chối' : 'Tạm ngưng'}
              </button>
            </div>
            </details>
          )}

          {detail.status === 'SUSPENDED' && (
            <button
              disabled={working}
              onClick={() => void decide('reactivate')}
            >
              Khôi phục đối tác
            </button>
          )}

          <h3>Thành viên</h3>
          <ul className="partner-items">
            {detail.members.map((member) => (
              <li key={member.id}>
                <div><strong>{member.user.fullName}</strong><small>{member.user.email}</small></div>
                <span>{({CUSTOMER:'Khách hàng', STAFF:'Nhân viên', ADMIN:'Quản trị viên'} as Record<string,string>)[member.user.role] ?? member.user.role}</span>
                <span>{member.isActive ? 'Đang có quyền' : 'Đã thu hồi'} · {({ACTIVE:'Hoạt động', BLOCKED:'Đã khóa', INACTIVE:'Ngừng hoạt động', SUSPENDED:'Tạm ngưng'} as Record<string,string>)[member.user.status] ?? member.user.status}</span>
              </li>
            ))}
          </ul>
          <h3>Khách sạn</h3>
          <ul className="partner-items">
            {detail.hotels.map((hotel) => (
              <li key={hotel.id}>
                <strong>{hotel.name}</strong><span>{({ACTIVE:'Hoạt động', PUBLISHED:'Đã công khai', DRAFT:'Bản nháp', PENDING:'Chờ duyệt', INACTIVE:'Ngừng hoạt động', SUSPENDED:'Tạm ngưng', APPROVED:'Đã duyệt', REJECTED:'Từ chối'} as Record<string,string>)[hotel.status] ?? hotel.status}</span>
              </li>
            ))}
          </ul>
          {!detail.hotels.length && <p>Đối tác chưa có khách sạn.</p>}
        </section>
        </PopupDialog>
      )}
    </main>
  );
}