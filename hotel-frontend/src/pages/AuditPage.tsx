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
const ACTION_LABELS: Record<string, string> = {
  "ACCOUNT_PROFILE_UPDATED": "Cập nhật hồ sơ tài khoản",
  "ACCOUNT_PASSWORD_CHANGED": "Đổi mật khẩu",
  "VNPAY_REFUND_SUBMITTED": "Gửi yêu cầu hoàn tiền VNPay",
  "VNPAY_REFUND_RESULT": "Kết quả hoàn tiền VNPay",
  "FRONT_DESK_REFUNDED": "Hoàn tiền tại lễ tân",
  "BOOKING_CHARGE_ADDED": "Thêm phụ thu đặt phòng",
  "BOOKING_CHARGE_VOIDED": "Hủy khoản phụ thu",
  "BOOKING_GUESTS_UPDATED": "Cập nhật khách lưu trú",
  "BOOKING_PRODUCT_CASH_COLLECTED": "Thu tiền dịch vụ",
  "BOOKING_PRODUCT_RECORDED": "Ghi nhận dịch vụ",
  "BOOKING_PRODUCT_VOIDED": "Hủy chi phí dịch vụ",
  "BOOKING_REPRESENTATIVES_UPDATED": "Cập nhật người đại diện",
  "BOOKING_ROOM_TRANSFERRED": "Chuyển phòng",
  "HOTEL_ASSIGNMENT_GRANTED": "Phân công nhân viên",
  "HOTEL_ASSIGNMENT_REVOKED": "Thu hồi phân công",
  "HOTEL_CANCELLATION_POLICY_CHANGED": "Cập nhật chính sách hủy",
  "HOTEL_CHARGE_POLICY_UPDATED": "Cập nhật chính sách phụ thu",
  "HOTEL_CREATED": "Tạo khách sạn",
  "HOTEL_DEACTIVATED": "Ngừng hoạt động khách sạn",
  "HOTEL_MODULE_DISABLED": "Tắt phân hệ",
  "HOTEL_MODULE_ENABLED": "Bật phân hệ",
  "HOTEL_PRODUCT_CREATED": "Tạo sản phẩm, dịch vụ",
  "HOTEL_PRODUCT_DEACTIVATED": "Ngừng kinh doanh dịch vụ",
  "HOTEL_PRODUCT_UPDATED": "Cập nhật sản phẩm, dịch vụ",
  "HOTEL_UPDATED": "Cập nhật khách sạn",
  "LOYALTY_POLICY_UPDATED": "Cập nhật chính sách điểm thưởng",
  "LOYALTY_REDEEMED": "Đổi điểm thưởng",
  "PARTNER_APPLICATION_CREATED": "Tạo hồ sơ đối tác",
  "PARTNER_APPLICATION_RESUBMITTED": "Nộp lại hồ sơ đối tác",
  "PARTNER_APPROVED": "Duyệt đối tác",
  "PARTNER_COMMISSION_RATE_CHANGED": "Đổi tỷ lệ hoa hồng",
  "PARTNER_MEMBER_REVOKED": "Thu hồi quyền thành viên",
  "PARTNER_MEMBER_ROLE_PROMOTED": "Thay đổi quyền thành viên",
  "PARTNER_REACTIVATED": "Khôi phục đối tác",
  "PARTNER_REJECTED": "Từ chối đối tác",
  "PARTNER_SUSPENDED": "Tạm ngưng đối tác",
  "REFUND_TRANSFER_COMPLETED": "Hoàn tất chuyển khoản hoàn tiền",
  "ROOM_TASK_AUTO_CREATED": "Tự động tạo việc dọn phòng",
  "ROOM_TASK_CREATED": "Tạo công việc phòng",
  "ROOM_TASK_LINKED": "Liên kết công việc phòng",
  "ROOM_TASK_UPDATED": "Cập nhật công việc phòng",
  "ROOM_TASK_START": "Bắt đầu công việc",
  "ROOM_TASK_COMPLETE": "Hoàn thành công việc",
  "ROOM_TASK_APPROVE": "Hoàn thành công việc (cũ)",
  "ROOM_TASK_SUBMIT": "Gửi kiểm tra (cũ)",
  "ROOM_TASK_REOPEN": "Mở lại công việc (cũ)",
  "ROOM_TASK_CANCEL": "Hủy công việc",
  "ROOM_TASK_DELETED": "Xóa công việc đã hủy",
  "SETTLEMENT_BANK": "Cập nhật tài khoản ngân hàng",
  "SETTLEMENT_CREATE": "Lập phiếu đối soát",
  "SETTLEMENT_DISPUTE": "Báo cần kiểm tra đối soát",
  "SETTLEMENT_RECEIVED": "Xác nhận nhận tiền",
  "SETTLEMENT_REVIEW": "Xử lý phiếu cần kiểm tra",
  "SETTLEMENT_TRANSFER": "Ghi nhận chuyển khoản",
  "SETTLEMENT_VNPAY_CREATE": "Tạo giao dịch VNPay đối soát",
  "SETTLEMENT_VNPAY_IPN": "Nhận kết quả VNPay IPN",
  "SETTLEMENT_VNPAY_QUERY": "Tra cứu giao dịch VNPay",
  "USER_ROLE_CHANGED": "Đổi vai trò tài khoản",
  "USER_STATUS_CHANGED": "Đổi trạng thái tài khoản",
  "VOUCHER_CREATED": "Tạo mã ưu đãi",
  "VOUCHER_DISABLED": "Tạm ngưng mã ưu đãi",
  "VOUCHER_UPDATED": "Cập nhật mã ưu đãi",
  "VOUCHER_DELETED": "Xóa mã ưu đãi"
};
const ENTITY_LABELS: Record<string, string> = {
  "User": "Tài khoản",
  "Hotel": "Khách sạn",
  "HotelStaff": "Phân công nhân viên",
  "Partner": "Đối tác",
  "PartnerMember": "Thành viên đối tác",
  "Booking": "Đặt phòng",
  "Room": "Phòng",
  "RoomType": "Loại phòng",
  "RoomTask": "Buồng phòng và bảo trì",
  "HotelVoucher": "Mã ưu đãi",
  "HotelProduct": "Sản phẩm và dịch vụ",
  "HotelSettlement": "Phiếu đối soát",
  "Review": "Đánh giá",
  "Payment": "Thanh toán",
  "Refund": "Hoàn tiền",
  "BookingCharge": "Phụ thu",
  "BookingProductUsage": "Chi phí dịch vụ",
  "BookingServiceRequest": "Yêu cầu dịch vụ",
  "BookingChangeRequest": "Yêu cầu đổi lịch",
  "BookingCancellation": "Yêu cầu hủy phòng",
  "ChatConversation": "Hỗ trợ khách hàng",
  "LoyaltyRedemption": "Đổi điểm thưởng"
};
const ACTION_GROUPS = [
  ['BOOKING', 'Đặt phòng'], ['ROOM', 'Phòng và vận hành'], ['USER', 'Quản lý người dùng'], ['ACCOUNT', 'Hồ sơ tài khoản'], ['FRONT_DESK', 'Lễ tân'], ['VNPAY', 'VNPay'],
  ['HOTEL', 'Khách sạn'], ['PARTNER', 'Đối tác'], ['SETTLEMENT', 'Đối soát'],
  ['VOUCHER', 'Mã ưu đãi'], ['PAYMENT', 'Thanh toán'], ['REFUND', 'Hoàn tiền'],
  ['SUPPORT', 'Hỗ trợ'], ['SERVICE', 'Dịch vụ'], ['LOYALTY', 'Điểm thưởng'],
];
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
        eyebrow="LỊCH SỬ HOẠT ĐỘNG"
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
          <select value={action} onChange={(e) => setAction(e.target.value)}>
            <option value="">Tất cả thao tác</option>
            {ACTION_GROUPS.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
          </select>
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
                      <span className="biz-audit-code" title={row.action}>{ACTION_LABELS[row.action] ?? row.action}</span>
                    </td>
                    <td>
                      <strong>{ENTITY_LABELS[row.entityType] ?? row.entityType}</strong>
                      <small title={row.entityId}>{row.entityId.length > 16 ? `#${row.entityId.slice(0, 12)}…` : row.entityId}</small>
                    </td>
                    <td>
                      <button onClick={() => setSelected(row)}>Chi tiết</button>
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
          <div className="biz-page biz-dialog-surface audit-detail">
            <dl className="biz-detail-list">
              <dt>Thời gian</dt>
              <dd>{businessTime(selected.createdAt)}</dd>
              <dt>Người thực hiện</dt>
              <dd>{selected.actorName || 'Hệ thống'}</dd>
              <dt>Thao tác</dt>
              <dd>{ACTION_LABELS[selected.action] ?? selected.action} <small>({selected.action})</small></dd>
              <dt>Tài nguyên</dt>
              <dd>
                {ENTITY_LABELS[selected.entityType] ?? selected.entityType} · {selected.entityId}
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