import { managementPath } from '../../services/management-navigation';
import { confirmPopup, usePopupMessage } from '../../components/RealtimeToast';
import { useEffect, useState, type FormEvent } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useAuthStore } from '../../stores/auth.store';
import { getAdminApiError } from '../services/admin.service';
import {
  getAdminHotels,
  type AdminHotel,
} from '../services/hotel-admin.service';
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
} from '../services/settlement.service';
import './FinancePage.css';
import './SettlementsPage.css';

const directionLabel = {
  HOTEL_TO_PLATFORM: 'Khách sạn trả hoa hồng',
  PLATFORM_TO_HOTEL: 'Nền tảng trả khách sạn',
};
const statusLabel = {
  PENDING: 'Chờ thanh toán',
  AWAITING_CONFIRMATION: 'Chờ khách sạn xác nhận',
  PAID: 'Đã hoàn tất',
  DISPUTED: 'Cần kiểm tra',
};
const day = (value: string) => value.slice(0, 10);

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
  const [hotels, setHotels] = useState<AdminHotel[]>([]);
  const [search, setSearch] = useState('');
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
    const timer = window.setTimeout(() => {
      void getAdminHotels(
        { page: 1, limit: 50, search: search || undefined },
        controller.signal,
      )
        .then((data) => {
          if (!controller.signal.aborted) setHotels(data.data);
        })
        .catch((e: unknown) => {
          if (!controller.signal.aborted) setError(getAdminApiError(e));
        });
    }, 250);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [search]);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setRows([]);
    setSummary(null);
    void listSettlements({ page }, controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) {
          setRows(data.data);
          setSummary(data.summary);
          setPages(Math.max(1, data.meta.totalPages));
        }
      })
      .catch((e: unknown) => {
        if (!controller.signal.aborted) setError(getAdminApiError(e));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [page, reload]);

  useEffect(() => {
    const controller = new AbortController();
    setDetail(null);
    setReason('');
    setTransfer({ reference: '', proofUrl: '' });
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
        });
    return () => controller.abort();
  }, [selected, reload]);

  useEffect(() => {
    if (!location.search.includes('vnp_TxnRef')) return;
    const controller = new AbortController();
    void verifySettlementReturn(location.search, controller.signal)
      .then((value) => {
        if (controller.signal.aborted) return;
        setMessage(
          !value.validSignature
            ? 'Chữ ký VNPay không hợp lệ.'
            : value.success
              ? 'VNPay báo thành công. Làm mới để xem xác nhận IPN.'
              : 'VNPay chưa báo thanh toán thành công.',
        );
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
    successMessage = 'Đã cập nhật phiếu đối soát.',
  ) {
    if (working) return;
    setWorking(true);
    setError('');
    setMessage('');
    setReady(null);
    try {
      await work();
      setMessage(successMessage);
      setReload((value) => value + 1);
    } catch (e) {
      setDetail(null);
      setError(getAdminApiError(e));
    } finally {
      setWorking(false);
    }
  }

  async function preview(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setReady(null);
    await action(async () => {
      const value = await availableSettlements(draft);
      setReady(value);
    }, 'Đã tính các khoản đủ điều kiện.');
  }

  const payout = detail?.direction === 'PLATFORM_TO_HOTEL';

  return (
    <main className="finance-page pms-page pms-settlements">
      <header className="finance-heading">
        <div>
          <h1>Công nợ & đối soát</h1>
          <span>
            {isAdmin
              ? 'Lập phiếu và theo dõi chi trả.'
              : 'Thanh toán hoa hồng và xác nhận nhận tiền.'}
          </span>
        </div>
        <button
          disabled={working || loading}
          onClick={() => {
            setError('');
            setReload((value) => value + 1);
          }}
        >
          Làm mới
        </button>
      </header>
      <p className="finance-note">
        Kỳ tính theo ngày trả phòng thực tế. Chỉ lấy booking đã trả phòng,
        payment thành công và chưa có khoản hoàn tiền đang chờ hoặc đã hoàn.
        Tiền mặt: khách sạn trả hoa hồng. VNPay: nền tảng trả phần khách sạn
        hưởng.
      </p>
      {summary && (
        <section
          className="finance-cards"
          aria-label="Tổng công nợ theo phiếu"
        >
          {[
            ['Khách sạn còn phải trả', summary.hotelDebt],
            ['Nền tảng còn phải chuyển', summary.platformDebt],
            ['Đã chuyển, chờ xác nhận', summary.awaiting],
            ['Cần kiểm tra riêng', summary.disputed],
            ['Đã hoàn tất đối soát', summary.paid],
          ].map(([label, amount]) => (
            <article key={label}>
              <span>{label}</span>
              <strong>{formatFinanceMoney(amount)}</strong>
            </article>
          ))}
        </section>
      )}
      <form
        className="finance-filters"
        onSubmit={(event) => void preview(event)}
      >
        <label>
          Tìm khách sạn
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </label>
        <label>
          Khách sạn
          <select
            required
            value={draft.hotelId}
            disabled={working}
            onChange={(e) => {
              setReady(null);
              setDraft({ ...draft, hotelId: e.target.value });
            }}
          >
            <option value="">Chọn khách sạn</option>
            {draft.hotelId &&
              !hotels.some((hotel) => hotel.id === draft.hotelId) && (
                <option value={draft.hotelId}>Khách sạn đã chọn</option>
              )}
            {hotels.map((hotel) => (
              <option key={hotel.id} value={hotel.id}>
                {hotel.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Từ ngày
          <input
            type="date"
            required
            value={draft.from}
            disabled={working}
            onChange={(e) => {
              setReady(null);
              setDraft({ ...draft, from: e.target.value });
            }}
          />
        </label>
        <label>
          Đến ngày
          <input
            type="date"
            required
            value={draft.to}
            disabled={working}
            onChange={(e) => {
              setReady(null);
              setDraft({ ...draft, to: e.target.value });
            }}
          />
        </label>
        <label>
          Chiều thanh toán
          <select
            value={draft.direction}
            disabled={working}
            onChange={(e) => {
              setReady(null);
              setDraft({
                ...draft,
                direction: e.target.value as SettlementDirection,
              });
            }}
          >
            {Object.entries(directionLabel).map(([key, value]) => (
              <option key={key} value={key}>
                {value}
              </option>
            ))}
          </select>
        </label>
        <button type="submit" disabled={working}>
          Tính khoản chưa lập phiếu
        </button>
      </form>
      {ready && (
        <div className="settlement-ready">
          <strong>
            {ready.count} khoản · {formatFinanceMoney(ready.amount)}
          </strong>
          {isAdmin && ready.count > 0 && (
            <button
              disabled={working}
              onClick={() =>
                void action(async () => {
                  const created = await createSettlement(draft);
                  setSelected(created.id);
                  setPage(1);
                })
              }
            >
              Lập phiếu đối soát
            </button>
          )}
        </div>
      )}
      
      
      {loading && <p role="status">Đang tải phiếu...</p>}
      <div className="finance-table-wrap">
        <table className="finance-table">
          <thead>
            <tr>
              <th>Khách sạn</th>
              <th>Kỳ trả phòng</th>
              <th>Chiều thanh toán</th>
              <th>Số tiền</th>
              <th>Trạng thái</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id}>
                <td>
                  {row.hotel.name}
                  <small>{row._count.commissions} khoản</small>
                </td>
                <td>
                  {day(row.periodFrom)} – {day(row.periodTo)}
                </td>
                <td>{directionLabel[row.direction]}</td>
                <td>{formatFinanceMoney(row.amount)}</td>
                <td>{statusLabel[row.status]}</td>
                <td>
                  <button
                    disabled={working}
                    onClick={() => {
                      setDetail(null);
                      if (selected === row.id)
                        setReload((value) => value + 1);
                      else setSelected(row.id);
                    }}
                  >
                    Chi tiết
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {!loading && !rows.length && (
          <p className="finance-empty">Chưa có phiếu đối soát.</p>
        )}
      </div>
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
      {detail && (
        <section className="settlement-detail">
          <header className="finance-heading">
            <h2>Phiếu {detail.id.slice(0, 8)}</h2>
            <button
              disabled={working}
              onClick={() => {
                setSelected('');
                setDetail(null);
              }}
            >
              Đóng
            </button>
          </header>
          <p>
            {detail.hotel.name} · {directionLabel[detail.direction]}
          </p>
          <strong>
            {formatFinanceMoney(detail.amount)} ·{' '}
            {statusLabel[detail.status]}
          </strong>
          {detail.disputeReason && (
            <p className="finance-error">{detail.disputeReason}</p>
          )}
          {payout && (
            <p>
              Tài khoản nhận: {detail.bankName || 'Chưa khai báo'} ·{' '}
              {detail.bankAccount || '—'} · {detail.accountName || '—'}
            </p>
          )}
          {detail.transferReference && (
            <p>Mã chuyển khoản: {detail.transferReference}</p>
          )}
          {detail.proofUrl && (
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
            detail.bankAccount && (
              <form
                className="finance-filters"
                onSubmit={(e) => {
                  e.preventDefault();
                  void action(() =>
                    declareSettlementTransfer(detail.id, {
                      reference: transfer.reference.trim(),
                      proofUrl: transfer.proofUrl.trim() || undefined,
                    }),
                  );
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
          {!isAdmin && !payout && detail.status === 'PENDING' && (
            <button
              className="finance-primary"
              disabled={working}
              onClick={() =>
                void action(async () => {
                  const result = await paySettlement(detail.id);
                  window.location.assign(result.paymentUrl);
                })
              }
            >
              Thanh toán hoa hồng qua VNPay
            </button>
          )}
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
          <div className="finance-table-wrap">
            <table className="finance-table">
              <thead>
                <tr>
                  <th>Booking</th>
                  <th>Doanh thu</th>
                  <th>Tỷ lệ</th>
                  <th>Hoa hồng</th>
                  <th>Khách sạn hưởng</th>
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
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {detail.payments.map((payment) => (
            <p key={payment.id}>
              VNPay: {payment.reference} · {payment.status} ·{' '}
              {formatFinanceMoney(payment.amount)}
              {payment.providerTransactionId &&
                ` · Mã ngân hàng: ${payment.providerTransactionId}`}
            </p>
          ))}
        </section>
      )}
    </main>
  );
}