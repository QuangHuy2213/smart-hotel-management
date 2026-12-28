import { managementPath } from '../services/management-navigation';
import { usePopupMessage } from '../components/RealtimeToast';
import { useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { useAuthStore } from '../stores/auth.store';
import { getApiErrorMessage } from '../services/auth.service';
import {
  APPLICATION_LABELS,
  getMyPartner,
  getMyPartners,
  saveApplication,
  type ApplicationDetail,
  type MyPartner,
  type PartnerApplication,
} from '../services/partner.service';
import './PartnerApplicationPage.css';

const fields: {
  key: keyof PartnerApplication;
  label: string;
  max: number;
  min?: number;
  type?: string;
  required?: boolean;
}[] = [
  { key: 'name', label: 'Tên đối tác', min: 2, max: 180, required: true },
  { key: 'email', label: 'Email liên hệ', type: 'email', max: 255, required: true },
  { key: 'phone', label: 'Điện thoại', min: 7, max: 20, required: true },
  { key: 'legalName', label: 'Tên pháp lý', max: 255 },
  { key: 'taxCode', label: 'Mã số thuế', max: 30 },
  { key: 'address', label: 'Địa chỉ', max: 255 },
  { key: 'representativeName', label: 'Người đại diện', max: 120 },
  { key: 'representativePhone', label: 'Điện thoại đại diện', max: 20 },
  { key: 'businessLicenseUrl', label: 'Đường dẫn giấy phép kinh doanh', type: 'url', max: 2000 },
  { key: 'logoUrl', label: 'Đường dẫn logo', type: 'url', max: 2000 },
  { key: 'websiteUrl', label: 'Website', type: 'url', max: 2000 },
];

export default function PartnerApplicationPage() {
  const user = useAuthStore((state) => state.user);
  return <ApplicationView key={user?.id} />;
}

function ApplicationView() {
  const user = useAuthStore((state) => state.user);
  const [rows, setRows] = useState<MyPartner[]>([]);
  const [selected, setSelected] = useState('');
  const [detail, setDetail] = useState<ApplicationDetail | null>(null);
  const [reload, setReload] = useState(0);
  const [loading, setLoading] = useState(true);
  const [detailLoading, setDetailLoading] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState(false);
  const [, setError] = usePopupMessage('error');
  const [, setMessage] = usePopupMessage('success');

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setLoaded(false);
    void getMyPartners(controller.signal)
      .then((data) => {
        if (controller.signal.aborted) return;
        setRows(data);
        setLoaded(true);
        setSelected((id) => {
          if (id && data.some((row) => row.id === id)) return id;
          return data.find((row) => row.status === 'PENDING')?.id
            ?? data[0]?.id ?? '';
        });
      })
      .catch((e: unknown) => {
        if (!controller.signal.aborted) setError(getApiErrorMessage(e));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [reload]);

  useEffect(() => {
    const controller = new AbortController();
    setDetail(null);
    setDetailLoading(Boolean(selected));
    if (selected) {
      void getMyPartner(selected, controller.signal)
        .then((data) => {
          if (!controller.signal.aborted) setDetail(data);
        })
        .catch((e: unknown) => {
          if (!controller.signal.aborted) setError(getApiErrorMessage(e));
        })
        .finally(() => {
          if (!controller.signal.aborted) setDetailLoading(false);
        });
    }
    return () => controller.abort();
  }, [selected, reload]);

  async function submit(body: PartnerApplication) {
    if (saving) return;
    setSaving(true);
    setError('');
    setMessage('');
    try {
      const result = await saveApplication(body, selected || undefined);
      setMessage(result.message);
      setReload((value) => value + 1);
    } catch (e) {
      setError(getApiErrorMessage(e));
    } finally {
      setSaving(false);
    }
  }

  const isCustomer = user?.role === 'CUSTOMER';
  const hasPending = rows.some((row) => row.status === 'PENDING');
  const editable = loaded && !loading && !detailLoading && (
    !selected ? !hasPending : Boolean(detail && detail.id === selected && (
      detail.status === 'PENDING' || (detail.status === 'REJECTED' && !hasPending)
    ))
  );

  const currentDetail = detail?.id === selected ? detail : null;

  return (
    <main className="voy-partner-application">
      <header className="vpa-heading">
        <div>
          <h1>{isCustomer ? 'Đăng ký đối tác khách sạn' : 'Hồ sơ đối tác'}</h1>
          <p>Đăng ký hợp tác và quản lý thông tin cơ sở lưu trú trên Voynesta.</p>
        </div>
        <div className="vpa-actions">
          <button type="button" className="vpa-button vpa-button-secondary" disabled={saving || loading || detailLoading} onClick={() => {
            setError('');
            setReload((value) => value + 1);
          }}>Làm mới</button>
          {loaded && rows.length > 0 && !hasPending && !loading && selected && (
            <button type="button" className="vpa-button vpa-button-primary" disabled={saving} onClick={() => {
              setSelected('');
              setError('');
              setMessage('');
            }}>Hồ sơ mới</button>
          )}
        </div>
      </header>
      {loading && <p className="vpa-feedback" role="status">Đang tải hồ sơ...</p>}
      {!loading && loaded && rows.length > 0 && (
        <section className="vpa-card vpa-records">
          <label className="vpa-picker">
            <span>Hồ sơ của bạn</span>
            <select value={selected} disabled={saving} onChange={(e) => {
              setSelected(e.target.value);
              setError('');
              setMessage('');
            }}>
              <option value="" disabled={hasPending}>Hồ sơ mới</option>
              {rows.map((row) => (
                <option key={row.id} value={row.id}>
                  {row.name} — {APPLICATION_LABELS[row.status]}
                </option>
              ))}
            </select>
          </label>
          {detailLoading && <p className="vpa-feedback" role="status">Đang tải thông tin hồ sơ...</p>}
          {!detailLoading && currentDetail && (
            <div className="vpa-record-detail">
              <div className="vpa-record-heading">
                <h2>{currentDetail.name}</h2>
                <span className="vpa-status" data-status={currentDetail.status}>
                  {APPLICATION_LABELS[currentDetail.status]}
                </span>
              </div>
              <dl className="vpa-record-meta">
                <div><dt>Mã hồ sơ</dt><dd>{currentDetail.code}</dd></div>
                {['APPROVED', 'SUSPENDED'].includes(currentDetail.status) && (
                  <div><dt>Hoa hồng</dt><dd>{currentDetail.commissionRate}%</dd></div>
                )}
              </dl>
              {currentDetail.status === 'PENDING' && <p>Hồ sơ của bạn đang được xem xét. Bạn có thể cập nhật thông tin trong thời gian chờ.</p>}
              {currentDetail.status === 'REJECTED' && (
                <>
                  {currentDetail.rejectionReason && (
                    <p className="vpa-rejection"><strong>Lý do từ chối:</strong> {currentDetail.rejectionReason}</p>
                  )}
                  <p>{hasPending ? 'Bạn đang có một hồ sơ khác chờ xét duyệt.' : 'Vui lòng bổ sung thông tin và gửi lại hồ sơ.'}</p>
                </>
              )}
              {currentDetail.status === 'APPROVED' && (isCustomer ? (
                <p>Hồ sơ đã được chấp thuận. Vui lòng đăng nhập lại để truy cập khu vực quản lý khách sạn.</p>
              ) : (
                <Link className="vpa-button vpa-button-primary" to={managementPath('hotels')}>Quản lý khách sạn</Link>
              ))}
              {currentDetail.status === 'SUSPENDED' && <p>Hồ sơ đang tạm ngưng. Vui lòng liên hệ bộ phận hỗ trợ đối tác.</p>}
              {currentDetail.status === 'INACTIVE' && <p>Hồ sơ này không còn hoạt động.</p>}
            </div>
          )}
          {!detailLoading && selected && !currentDetail && <p className="vpa-feedback">Không tải được chi tiết hồ sơ. Vui lòng thử làm mới.</p>}
          {!selected && hasPending && <p className="vpa-feedback">Bạn đã có hồ sơ chờ duyệt. Vui lòng chọn hồ sơ đó để cập nhật.</p>}
        </section>
      )}
      {!loading && !loaded && <p className="vpa-feedback vpa-card">Không tải được danh sách hồ sơ. Vui lòng thử làm mới.</p>}
      {editable && (
        <ApplicationForm
          key={`${selected}:${reload}`}
          initial={selected ? detail : null}
          email={user?.email ?? ''}
          isCustomer={isCustomer}
          saving={saving}
          onSubmit={submit}
        />
      )}
    </main>
  );
}

function ApplicationForm({ initial, email, isCustomer, saving, onSubmit }: {
  initial: ApplicationDetail | null;
  email: string;
  isCustomer: boolean;
  saving: boolean;
  onSubmit: (body: PartnerApplication) => Promise<void>;
}) {
  const [values, setValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(fields.map(({ key }) => [
      key, initial?.[key] ?? (key === 'email' ? email : ''),
    ])),
  );
  const [, setError] = usePopupMessage('error');

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    const body: PartnerApplication = { name: '', email: '', phone: '' };
    for (const field of fields) {
      const value = values[field.key].trim();
      if (field.required && value.length < (field.min ?? 1)) {
        setError(`${field.label} chưa hợp lệ.`);
        return;
      }
      if (value && field.type === 'url') {
        try {
          const url = new URL(value);
          if (!['http:', 'https:'].includes(url.protocol)) throw new Error();
        } catch {
          setError(`${field.label} phải là URL http hoặc https đầy đủ.`);
          return;
        }
      }
      if (value || field.required) body[field.key] = value;
    }
    body.email = body.email.toLowerCase();
    setError('');
    void onSubmit(body);
  }

  return (
    <form className="vpa-form" onSubmit={handleSubmit}>
      <div className="vpa-form-content">
        <div className="vpa-form-heading">
          <h2>{initial ? 'Cập nhật hồ sơ' : 'Thông tin đăng ký'}</h2>
          <p>Các trường có dấu * là bắt buộc.</p>
        </div>
        {[
          { title: 'Thông tin đối tác', keys: ['name', 'email', 'phone', 'websiteUrl', 'logoUrl'] },
          { title: 'Thông tin doanh nghiệp', keys: ['legalName', 'taxCode', 'address', 'businessLicenseUrl'] },
          { title: 'Người đại diện', keys: ['representativeName', 'representativePhone'] },
        ].map((group) => (
          <section className="vpa-card vpa-section" key={group.title}>
            <h3>{group.title}</h3>
            <div className="vpa-field-grid">
              {group.keys.map((key) => {
                const field = fields.find((item) => item.key === key)!;
                return (
                  <label key={field.key} className={['address', 'businessLicenseUrl', 'logoUrl'].includes(field.key) ? 'vpa-field-wide' : undefined}>
                    <span>{field.label}{field.required && <span className="vpa-required"> *</span>}</span>
                    <input type={field.type ?? 'text'} required={field.required}
                      minLength={field.min} maxLength={field.max} disabled={saving}
                      value={values[field.key]} placeholder={field.type === 'url' ? 'https://…' : field.label}
                      onChange={(event) => setValues((current) => ({
                        ...current, [field.key]: event.target.value,
                      }))} />
                  </label>
                );
              })}
            </div>
          </section>
        ))}
      </div>
      <aside className="vpa-card vpa-summary">
        <h2>{initial ? 'Lưu hồ sơ' : 'Gửi hồ sơ'}</h2>
        <p>Vui lòng kiểm tra thông tin trước khi gửi xét duyệt. Tỷ lệ hoa hồng sẽ được xác nhận khi hồ sơ được chấp thuận.</p>
        {isCustomer && (
          <div className="vpa-account-note">
            <strong>Lưu ý về tài khoản</strong>
            <p>Sau khi được chấp thuận, tài khoản này sẽ chuyển sang tài khoản quản lý khách sạn. Bạn cần đăng nhập lại; các chức năng chỉ dành cho khách hàng sẽ không còn sử dụng được bằng tài khoản này.</p>
          </div>
        )}
        <button type="submit" className="vpa-button vpa-button-primary vpa-submit" disabled={saving}>
          {saving ? 'Đang gửi…' : initial?.status === 'REJECTED'
            ? 'Gửi lại hồ sơ' : initial ? 'Lưu cập nhật' : 'Gửi hồ sơ'}
        </button>
      </aside>
    </form>
  );
}
