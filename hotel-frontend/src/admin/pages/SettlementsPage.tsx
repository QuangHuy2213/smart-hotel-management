import { managementPath } from '../../services/management-navigation';
import { confirmPopup, notifyPopup, PopupDialog, usePopupMessage } from '../../components/RealtimeToast';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useAuthStore } from '../../stores/auth.store';
import { getAdminApiError } from '../services/admin.service';
import { BusinessHotelSelect } from '../../components/BusinessShared';
import {
  formatFinanceMoney,
  vietnamMonthToDate,
} from '../services/finance.service';
import {
  availableSettlements,
  confirmSettlement,
  createSettlement,
  declareSettlementTransfer,
  disputeSettlement,
  reviewSettlement,
  reconcileSettlementPayment,
  listSettlements,
  paySettlement,
  saveSettlementBank,
  settlementDetail,
  verifySettlementReturn,
  type Settlement,
  type SettlementSummary,
  type SettlementDetail,
  type SettlementDirection,
  type SettlementDraft,
  type SettlementStatus,
} from '../services/settlement.service';
import './FinancePage.css';
import './SettlementsPage.css';

import { AdminSettlementsView, StaffSettlementsView, SettlementMetrics, SettlementStatusTag, directionLabel, statusLabel, day, hasBank } from './SettlementRoleViews';
import VietnamDateField from '../../components/VietnamDateField';
import { vietnamTime } from '../../components/vietnam-date';

// Tiền lưu theo Decimal(15,2), không trừ bằng số thực JavaScript.
function netMoney(gross: string, refunded: string | undefined) {
  if (refunded === undefined) return '—';
  const cents = (value: string) => {
    const match = /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(value);
    if (!match) return null;
    const number = BigInt(match[2]) * 100n + BigInt((match[3] ?? '').padEnd(2, '0'));
    return match[1] ? -number : number;
  };
  const a = cents(gross), b = cents(refunded);
  if (a === null || b === null) return '—';
  const net = a - b, absolute = net < 0n ? -net : net;
  return formatFinanceMoney(`${net < 0n ? '-' : ''}${absolute / 100n}.${String(absolute % 100n).padStart(2, '0')}`);
}

export default function SettlementsPage() {
  const user = useAuthStore((state) => state.user);
  if (!user || !['ADMIN', 'STAFF'].includes(user.role)) {
    return <p role="alert">Bạn không có quyền xem công nợ.</p>;
  }
  return (
    <SettlementView
      key={`${user.id}:${user.role}`}
      isAdmin={user.role === 'ADMIN'}
    />
  );
}

function SettlementView({ isAdmin }: { isAdmin: boolean }) {
  const location = useLocation();
  const navigate = useNavigate();
  const [draft, setDraft] = useState<SettlementDraft>(() => {
    const { to } = vietnamMonthToDate();
    const first = new Date(`${to}T00:00:00Z`);
    first.setUTCDate(first.getUTCDate() - 6);
    return {
      from: first.toISOString().slice(0, 10),
      to,
      hotelId: '',
      direction: 'HOTEL_TO_PLATFORM',
    };
  });
  const [hotelFilter, setHotelFilter] = useState('');
  const [directionFilter, setDirectionFilter] = useState<SettlementDirection | ''>('');
  const [statusFilter, setStatusFilter] = useState<SettlementStatus | ''>('');
  const [draftOpen, setDraftOpen] = useState(false);
  const [total, setTotal] = useState(0);
  const [listError, setListError] = useState('');
  const actionLock = useRef(false);
  const [rows, setRows] = useState<Settlement[]>([]);
  const [summary, setSummary] = useState<SettlementSummary | null>(null);
  const [page, setPage] = useState(1);
  const [pages, setPages] = useState(1);
  const [reload, setReload] = useState(0);
  const [loading, setLoading] = useState(true);
  const [working, setWorking] = useState(false);
  const [, setError] = usePopupMessage('error');
  const [, setMessage] = usePopupMessage('success');
  const [ready, setReady] = useState<{
    count: number;
    amount: string;
  } | null>(null);
  const [selected, setSelected] = useState('');
  const [detailLoading, setDetailLoading] = useState(false);
  const [detail, setDetail] = useState<SettlementDetail | null>(null);
  const [bank, setBank] = useState({
    bankName: '',
    bankAccount: '',
    accountName: '',
  });
  const [transfer, setTransfer] = useState({ reference: '', proofUrl: '' });
  const [reason, setReason] = useState('');


  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setListError('');
    void listSettlements({ page, hotelId: hotelFilter || undefined, direction: directionFilter || undefined, status: statusFilter || undefined }, controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) {
          setRows(data.data);
          setSummary(data.summary);
          const maxPage = Math.max(1, data.meta.totalPages);
          setPages(maxPage);
          setTotal(data.meta.total);
          if (page > maxPage) setPage(maxPage);
        }
      })
      .catch((e: unknown) => {
        if (!controller.signal.aborted) { setListError(getAdminApiError(e)); setRows([]); setSummary(null); setTotal(0); }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [page, reload, hotelFilter, directionFilter, statusFilter]);

  useEffect(() => {
    const controller = new AbortController();
    setDetail(null);
    setReason('');
    setTransfer({ reference: '', proofUrl: '' });
    setDetailLoading(Boolean(selected));
    if (selected)
      void settlementDetail(selected, controller.signal)
        .then((data) => {
          if (!controller.signal.aborted) {
            setDetail(data);
            setBank({
              bankName: data.bankName ?? '',
              bankAccount: data.bankAccount ?? '',
              accountName: data.accountName ?? '',
            });
          }
        })
        .catch((e: unknown) => {
          if (!controller.signal.aborted) setError(getAdminApiError(e));
        })
        .finally(() => { if (!controller.signal.aborted) setDetailLoading(false); });
    return () => controller.abort();
  }, [selected, reload]);

  useEffect(() => {
    if (!location.search.includes('vnp_TxnRef')) return;
    const controller = new AbortController();
    void verifySettlementReturn(location.search, controller.signal)
      .then((value) => {
        if (controller.signal.aborted) return;
        if (!value.validSignature) setError('Chữ ký VNPay không hợp lệ.');
        else if (!value.success) setError('VNPay chưa báo thanh toán thành công. Kiểm tra lại trạng thái phiếu trước khi thử lại.');
        else setMessage('VNPay báo thành công. Phiếu chỉ hoàn tất khi Backend xác nhận IPN hoặc tra cứu VNPay hợp lệ.');
        setReload((value) => value + 1);
        navigate(managementPath('settlements'), { replace: true });
      })
      .catch((e: unknown) => {
        if (!controller.signal.aborted) setError(getAdminApiError(e));
      });
    return () => controller.abort();
  }, [location.search, navigate]);

  async function action(
    work: () => Promise<unknown>,
    successMessage: string | null = 'Đã cập nhật phiếu đối soát.',
  ) {
    if (actionLock.current) return;
    actionLock.current = true;
    setWorking(true);
    setError('');
    setMessage('');
    try {
      await work();
      if (successMessage) setMessage(successMessage);
      setReload((value) => value + 1);
    } catch (e) {
      setError(getAdminApiError(e));
    } finally {
      actionLock.current = false;
      setWorking(false);
    }
  }

  async function preview(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (actionLock.current) return;
    if (!draft.hotelId || !draft.from || !draft.to || draft.from > draft.to) {
      setError('Chọn khách sạn và kỳ đối soát hợp lệ.'); return;
    }
    actionLock.current = true;
    setWorking(true);
    setReady(null);
    try { setReady(await availableSettlements(draft)); }
    catch (e) { setError(getAdminApiError(e)); }
    finally { actionLock.current = false; setWorking(false); }
  }

  function filter(direction: SettlementDirection | '', status: SettlementStatus | '') {
    setDirectionFilter(direction); setStatusFilter(status); setPage(1);
  }
  function openDraft() {
    setReady(null);
    setDraft(current => ({ ...current, hotelId: hotelFilter || current.hotelId }));
    setDraftOpen(true);
  }
  function openRow(row: Settlement) {
    setSelected(row.id);
  }
  const expiredPayment = detail?.payments.some(payment => payment.status === 'PENDING' && payment.expiresAt && new Date(payment.expiresAt).getTime() <= Date.now());

  const payout = detail?.direction === 'PLATFORM_TO_HOTEL';

  const detailPanel = detail && (
    <section className="settlement-detail">
          <div className="settlement-overview">
            <div><span>Khách sạn</span><h3>{detail.hotel.name}</h3>
              <p>{directionLabel[detail.direction]}</p>
              <small>Kỳ đối soát: {day(detail.periodFrom)} – {day(detail.periodTo)}</small>
            </div>
            <div className="settlement-overview-amount"><span>Giá trị phiếu</span>
              <strong>{formatFinanceMoney(detail.amount)}</strong>
              <SettlementStatusTag status={detail.status} />
            </div>
          </div>
          {detail.disputeReason && (
            <p className="finance-error">{detail.disputeReason}</p>
          )}
          <p className="st-detail-meta">Lập phiếu: {vietnamTime(detail.createdAt)}{detail.transferredAt ? ` · Chuyển khoản: ${vietnamTime(detail.transferredAt)}` : ''}{detail.paidAt ? ` · Hoàn tất: ${vietnamTime(detail.paidAt)}` : ''}</p>
          {payout && (
            <p className="st-bank-info">
              Tài khoản nhận: {detail.bankName || 'Chưa khai báo'} ·{' '}
              {detail.bankAccount || '—'} · {detail.accountName || '—'}
            </p>
          )}
          {detail.transferReference && (
            <p>Mã chuyển khoản: {detail.transferReference}</p>
          )}
          {detail.proofUrl?.startsWith('https://') && (
            <a href={detail.proofUrl} target="_blank" rel="noreferrer">
              Xem chứng từ chuyển khoản
            </a>
          )}
          {payout && !isAdmin && detail.status === 'PENDING' && (
            <form
              className="finance-filters"
              onSubmit={(e) => {
                e.preventDefault();
                void action(() => saveSettlementBank(detail.id, bank));
              }}
            >
              <label>
                Ngân hàng
                <input
                  required
                  minLength={2}
                  maxLength={100}
                  disabled={working}
                  value={bank.bankName}
                  onChange={(e) =>
                    setBank({ ...bank, bankName: e.target.value })
                  }
                />
              </label>
              <label>
                Số tài khoản
                <input
                  required
                  pattern="[0-9]{4,40}"
                  disabled={working}
                  value={bank.bankAccount}
                  onChange={(e) =>
                    setBank({ ...bank, bankAccount: e.target.value })
                  }
                />
              </label>
              <label>
                Tên chủ tài khoản
                <input
                  required
                  minLength={2}
                  maxLength={120}
                  disabled={working}
                  value={bank.accountName}
                  onChange={(e) =>
                    setBank({ ...bank, accountName: e.target.value })
                  }
                />
              </label>
              <button disabled={working}>Lưu tài khoản nhận tiền</button>
            </form>
          )}
          {payout &&
            isAdmin &&
            detail.status === 'PENDING' &&
            hasBank(detail) && (
              <form
                className="finance-filters"
                onSubmit={(e) => {
                  e.preventDefault();
                  void (async () => {
                    if (transfer.proofUrl.trim() && !transfer.proofUrl.trim().startsWith('https://')) { setError('Link chứng từ phải dùng HTTPS.'); return; }
                    if (await confirmPopup(`Bạn đã chuyển thực tế ${formatFinanceMoney(detail.amount)} tới tài khoản ${detail.bankAccount}?`, { confirmLabel: 'Đã chuyển khoản' })) {
                      await action(() => declareSettlementTransfer(detail.id, { reference: transfer.reference.trim(), proofUrl: transfer.proofUrl.trim() || undefined }));
                    }
                  })();
                }}
              >
                <p className="finance-note">
                  Chuyển đúng số tiền tới tài khoản trên bằng ứng dụng ngân
                  hàng, sau đó ghi mã giao dịch.
                </p>
                <label>
                  Mã giao dịch ngân hàng
                  <input
                    required
                    minLength={6}
                    maxLength={150}
                    disabled={working}
                    value={transfer.reference}
                    onChange={(e) =>
                      setTransfer({
                        ...transfer,
                        reference: e.target.value,
                      })
                    }
                  />
                </label>
                <label>
                  Link chứng từ HTTPS (nếu có)
                  <input
                    type="url"
                    maxLength={2000}
                    disabled={working}
                    value={transfer.proofUrl}
                    onChange={(e) =>
                      setTransfer({ ...transfer, proofUrl: e.target.value })
                    }
                  />
                </label>
                <button disabled={working}>Ghi nhận đã chuyển khoản</button>
              </form>
            )}
          {!isAdmin &&
            payout &&
            detail.status === 'AWAITING_CONFIRMATION' && (
              <button
                disabled={working}
                onClick={async () => {
                  if (
                    (await confirmPopup(
                      'Bạn đã nhận đủ số tiền trong tài khoản ngân hàng?',
                    ))
                  )
                    void action(() => confirmSettlement(detail.id));
                }}
              >
                Tôi đã nhận đủ tiền
              </button>
            )}
          {isAdmin && payout && detail.status === 'PENDING' && !hasBank(detail) && <p className="finance-notice">Chờ STAFF cung cấp đầy đủ tài khoản ngân hàng trước khi chuyển khoản.</p>}
          {!isAdmin && !payout && detail.status === 'PENDING' && (
            <button
              className="finance-primary"
              disabled={working || Boolean(expiredPayment)}
              onClick={() => void (async () => {
                if (await confirmPopup(`Thanh toán hoa hồng ${formatFinanceMoney(detail.amount)} qua VNPay?`, { confirmLabel: 'Đến VNPay' })) {
                  await action(async () => {
                    const result = await paySettlement(detail.id);
                    window.location.assign(result.paymentUrl);
                  });
                }
              })()}
            >
              Thanh toán hoa hồng qua VNPay
            </button>
          )}
          {expiredPayment && detail.status !== 'PAID' && <p className="finance-notice">Giao dịch VNPay hết hạn nhưng chưa có kết quả cuối cùng. Dùng nút Kiểm tra VNPay trong lịch sử giao dịch. Chỉ thanh toán lại sau khi xác nhận giao dịch cũ thất bại.</p>}
          {isAdmin && detail.status === 'DISPUTED' && (
            <form
              className="finance-filters"
              onSubmit={(event) => {
                event.preventDefault();
                void action(() => reviewSettlement(detail.id, reason));
              }}
            >
              <label>
                Kết quả kiểm tra
                <input
                  required
                  minLength={5}
                  maxLength={500}
                  disabled={working}
                  value={reason}
                  onChange={(event) => setReason(event.target.value)}
                />
              </label>
              <button disabled={working}>
                Đã kiểm tra, tiếp tục đối soát
              </button>
            </form>
          )}
          {detail.status !== 'PAID' && detail.status !== 'DISPUTED' && (
            <form
              className="finance-filters"
              onSubmit={(e) => {
                e.preventDefault();
                void action(() => disputeSettlement(detail.id, reason));
              }}
            >
              <label>
                Lý do cần kiểm tra
                <input
                  required
                  minLength={5}
                  maxLength={500}
                  disabled={working}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                />
              </label>
              <button disabled={working}>Báo cần kiểm tra</button>
            </form>
          )}
          <h3 className="settlement-section-title">Chi tiết hoa hồng</h3>
          <div className="finance-table-wrap">
            <table className="finance-table">
              <thead>
                <tr>
                  <th>Booking</th>
                  <th>Doanh thu</th>
                  <th>Tỷ lệ</th>
                  <th>Hoa hồng</th>
                  <th>Khách sạn hưởng</th>
                  <th>Khấu trừ hoàn tiền</th>
                  <th>Đối soát ròng</th>
                </tr>
              </thead>
              <tbody>
                {detail.commissions.map((row) => (
                  <tr key={row.id}>
                    <td>{row.booking.code}</td>
                    <td>{formatFinanceMoney(row.grossAmount)}</td>
                    <td>{row.rate}%</td>
                    <td>{formatFinanceMoney(row.commissionAmount)}</td>
                    <td>{formatFinanceMoney(row.partnerNetAmount)}</td>
                    <td>{(payout ? row.refundedPartnerNetAmount : row.refundedCommissionAmount) === undefined ? '—' : formatFinanceMoney((payout ? row.refundedPartnerNetAmount : row.refundedCommissionAmount)!)}</td>
                    <td>{netMoney(payout ? row.partnerNetAmount : row.commissionAmount, payout ? row.refundedPartnerNetAmount : row.refundedCommissionAmount)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {!!detail.payments.length && <h3 className="settlement-section-title">Giao dịch thanh toán</h3>}
          {detail.payments.map((payment) => (
            <article key={payment.id} className="st-payment-record">
              <strong>{formatFinanceMoney(payment.amount)} · {({ PENDING: 'Chờ IPN', SUCCESS: 'Thành công', FAILED: 'Thất bại' } as Record<string, string>)[payment.status] ?? payment.status}</strong>
              <p>VNPay: {payment.reference}</p><small>Tạo lúc: {vietnamTime(payment.createdAt)}{payment.paidAt ? ` · Nhận tiền: ${vietnamTime(payment.paidAt)}` : ''}</small>
              {payment.providerTransactionId && <p>Mã ngân hàng: {payment.providerTransactionId}</p>}
              {!payout && payment.status === 'PENDING' && <div className="st-payment-check"><small>{payment.expiresAt ? `Hết hạn: ${vietnamTime(payment.expiresAt)}` : 'Chưa có kết quả cuối cùng'}</small><button type="button" disabled={working} onClick={() => void action(async () => {
                const result = await reconcileSettlementPayment(detail.id, payment.id);
                notifyPopup(result.message, { kind: result.status === 'SUCCESS' ? 'success' : result.status === 'FAILED' ? 'warning' : 'info' });
              }, null)}>Kiểm tra VNPay</button></div>}
            </article>
          ))}
        </section>
  );

  return (
    <main className={`finance-page pms-page pms-settlements st-workspace ${isAdmin ? 'st-admin' : 'st-staff'}`}>
      <header className="st-header">
        <div><span className="st-eyebrow">{isAdmin ? 'QUẢN TRỊ TÀI CHÍNH' : 'TÀI CHÍNH KHÁCH SẠN'}</span>
          <h1>{isAdmin ? 'Quản lý đối soát' : 'Công nợ của khách sạn'}</h1>
          <p>{isAdmin ? 'Lập phiếu, kiểm soát hoa hồng và chi trả cho đối tác.' : 'Thanh toán hoa hồng, nhận doanh thu và theo dõi phiếu của bạn.'}</p></div>
        <div className="st-header-actions"><button disabled={working || loading} onClick={() => setReload(v => v + 1)}>Làm mới</button>
          <button className="finance-primary" disabled={working} onClick={openDraft}>{isAdmin ? '+ Lập phiếu đối soát' : 'Tính khoản chưa lập phiếu'}</button></div>
      </header>
      <SettlementMetrics summary={summary} admin={isAdmin} onFilter={filter} />
      {!isAdmin && <section className="st-staff-guide"><div><strong>Thanh toán hoa hồng</strong><p>Chọn phiếu phải trả, kiểm tra số tiền và thanh toán bằng VNPay.</p></div><div><strong>Nhận doanh thu</strong><p>Cập nhật tài khoản ngân hàng, sau đó xác nhận khi đã thực nhận tiền.</p></div></section>}
      <section className="st-list-panel">
        <div className="st-list-heading"><div><h2>{isAdmin ? 'Danh sách phiếu' : 'Phiếu đối soát của tôi'}</h2><p>{loading ? 'Đang tải…' : `${total} phiếu theo bộ lọc`}</p></div><button onClick={() => {setHotelFilter(''); setSummary(null); filter('', ''); setReload(v => v + 1);}} disabled={working}>Xóa bộ lọc</button></div>
        <div className="st-filter-bar finance-filters">
          <BusinessHotelSelect value={hotelFilter} disabled={working} onChange={value => {setHotelFilter(value); setPage(1); setSummary(null);}} />
          <label>Chiều đối soát<select value={directionFilter} onChange={e => filter(e.target.value as SettlementDirection | '', statusFilter)} disabled={working}><option value="">Tất cả</option>{Object.entries(directionLabel).map(([key, value]) => <option key={key} value={key}>{value}</option>)}</select></label>
          <label>Trạng thái<select value={statusFilter} onChange={e => filter(directionFilter, e.target.value as SettlementStatus | '')} disabled={working}><option value="">Tất cả</option>{Object.entries(statusLabel).map(([key,value]) => <option key={key} value={key}>{value}</option>)}</select></label>
        </div>
        {listError ? <div className="finance-error" role="alert">{listError} <button onClick={() => setReload(v => v + 1)}>Thử lại</button></div> : isAdmin ? <AdminSettlementsView rows={rows} loading={loading} working={working} onOpen={openRow} /> : <StaffSettlementsView rows={rows} loading={loading} working={working} onOpen={openRow} />}
      </section>
      {draftOpen && <PopupDialog title={isAdmin ? 'Lập phiếu đối soát' : 'Tính khoản chưa lập phiếu'} busy={working} onClose={() => {setDraftOpen(false);setReady(null);}}>
        <div className="settlement-popup finance-page st-draft-popup">
          <p className="finance-note">Tính theo ngày trả phòng thực tế hoặc ngày hủy đã hoàn tất xử lý. Chỉ lấy khoản hoa hồng EARNED chưa lập phiếu, thanh toán thành công hoặc hoàn một phần, không có hoàn tiền đang chờ.</p>
          <form className="finance-filters st-draft-form" onSubmit={e => void preview(e)}>
            <BusinessHotelSelect value={draft.hotelId} disabled={working} all={false} required onChange={hotelId => {setReady(null);setDraft(current => ({...current,hotelId}));}} />
            <label>Từ ngày<VietnamDateField required value={draft.from} max={draft.to} disabled={working} onChange={from => {setReady(null);setDraft(current => ({...current,from}));}} /></label>
            <label>Đến ngày<VietnamDateField required value={draft.to} min={draft.from} disabled={working} onChange={to => {setReady(null);setDraft(current => ({...current,to}));}} /></label>
            <label>Chiều đối soát<select value={draft.direction} disabled={working} onChange={e => {setReady(null);setDraft(current => ({...current,direction:e.target.value as SettlementDirection}));}}>{Object.entries(directionLabel).map(([key,value]) => <option key={key} value={key}>{value}</option>)}</select></label>
            <button className="finance-primary" type="submit" disabled={working}>{working ? 'Đang xử lý…' : 'Tính số tiền'}</button>
          </form>
          {ready && <div className="st-preview-result"><span>{ready.count} khoản đủ điều kiện</span><strong>{formatFinanceMoney(ready.amount)}</strong>
            {ready.count > 200 && <p className="finance-notice">Tối đa 200 khoản mỗi phiếu. Hãy thu hẹp kỳ.</p>}
            {Number(ready.amount) <= 0 && <p className="finance-note">Không có số tiền ròng dương để lập phiếu.</p>}
            {isAdmin && <button className="finance-primary" disabled={working || ready.count < 1 || ready.count > 200 || Number(ready.amount) <= 0} onClick={() => void (async () => {
              if (!await confirmPopup(`Lập phiếu đối soát cho ${ready.count} khoản, dự kiến ${formatFinanceMoney(ready.amount)}?`, { confirmLabel: 'Lập phiếu' })) return;
              await action(async () => { const created = await createSettlement(draft); setDraftOpen(false); setReady(null); setHotelFilter(created.hotelId); setSummary(null); filter('', ''); setSelected(created.id); }, 'Đã lập phiếu đối soát.');
            })()}>Xác nhận lập phiếu</button>}
            {!isAdmin && <p className="finance-note">Đây là số tiền dự kiến. ADMIN là người lập phiếu chính thức.</p>}
          </div>}
          <footer className="settlement-popup-footer"><button disabled={working} onClick={() => {setDraftOpen(false);setReady(null);}}>Đóng</button></footer>
        </div>
      </PopupDialog>}
      <nav className="finance-pagination">
        <button
          disabled={loading || working || page <= 1}
          onClick={() => setPage(page - 1)}
        >
          Trang trước
        </button>
        <span>
          Trang {page} / {pages}
        </span>
        <button
          disabled={loading || working || page >= pages}
          onClick={() => setPage(page + 1)}
        >
          Trang sau
        </button>
      </nav>
      {selected ? (
        <PopupDialog title={detail ? `Phiếu đối soát · ${detail.id.slice(0, 8)}` : 'Chi tiết phiếu đối soát'}
          busy={working} onClose={() => { setSelected(''); setDetail(null); }}>
          <div className="settlement-popup finance-page">
            {detailPanel || <div role="status" className="admin-detail-loading">
              <p>{detailLoading ? 'Đang tải phiếu đối soát…' : 'Chưa lấy được phiếu đối soát.'}</p>
              <button type="button" disabled={working || detailLoading} onClick={() => setReload(v => v + 1)}>Tải lại</button>
            </div>}
            <footer className="settlement-popup-footer"><button type="button" disabled={working}
              onClick={() => { setSelected(''); setDetail(null); }}>Đóng</button></footer>
          </div>
        </PopupDialog>
      ) : null}
    </main>
  );
}