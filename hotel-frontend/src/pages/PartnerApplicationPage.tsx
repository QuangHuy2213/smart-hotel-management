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
  { key: 'businessLicenseUrl', label: 'Link giấy phép kinh doanh', type: 'url', max: 2000 },
  { key: 'logoUrl', label: 'Link logo', type: 'url', max: 2000 },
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

  return (
    <main className="partner-application">
      <header>
        <h1>{isCustomer ? 'Đăng ký trở thành đối tác' : 'Hồ sơ doanh nghiệp & đăng ký đối tác'}</h1>
        <p>Gửi hồ sơ để đăng ký quản lý khách sạn trên nền tảng.</p>
      </header>
      {isCustomer && (
        <section className="application-notice">
          <strong>Quy trình đăng ký đối tác</strong>
          <p>Gửi hồ sơ → Admin kiểm tra → Admin phê duyệt. Trong thời gian chờ, bạn vẫn là khách hàng và có thể sử dụng các chức năng hiện tại.</p>
          <p>Khi hồ sơ được duyệt, tài khoản hiện tại chuyển sang STAFF (quản lý khách sạn). Bạn cần đăng xuất và đăng nhập lại; dữ liệu đặt phòng và giao dịch đã có không bị xóa, nhưng quyền truy cập sẽ theo vai trò mới.</p>
        </section>
      )}
      <div className="partner-application-actions">
        <button disabled={saving || loading} onClick={() => {
          setError('');
          setReload((value) => value + 1);
        }}>Làm mới</button>
        {loaded && !hasPending && !loading && (
          <button disabled={saving} onClick={() => {
            setSelected('');
            setError('');
            setMessage('');
          }}>Hồ sơ mới</button>
        )}
      </div>
      {loading && <p role="status">Đang tải danh sách...</p>}
      {!loading && rows.length > 0 && (
        <label>
          Hồ sơ của bạn
          <select value={selected} disabled={saving} onChange={(e) => {
            setSelected(e.target.value);
            setError('');
            setMessage('');
          }}>
            <option value="">Hồ sơ mới</option>
            {rows.map((row) => (
              <option key={row.id} value={row.id}>
                {row.name} — {APPLICATION_LABELS[row.status]}
              </option>
            ))}
          </select>
        </label>
      )}
      {detailLoading && <p role="status">Đang tải hồ sơ...</p>}
      {!loading && !detailLoading && detail && detail.id === selected && (
        <section className="application-notice">
          <strong>{detail.name} · {APPLICATION_LABELS[detail.status]}</strong>
          <p>Mã: {detail.code} · Hoa hồng: {detail.commissionRate}%</p>
          {detail.rejectionReason && <p>Lý do từ chối: {detail.rejectionReason}</p>}
          {detail.status === 'PENDING' && <p>Hồ sơ đang chờ Admin xét duyệt. Bạn có thể cập nhật hồ sơ trong thời gian chờ.</p>}
          {detail.status === 'REJECTED' && <p>Bạn có thể sửa thông tin và gửi lại khi không có hồ sơ khác đang chờ duyệt.</p>}
          {detail.status === 'APPROVED' && (isCustomer ? (
            <p>Hồ sơ đã được duyệt. Hãy đăng xuất rồi đăng nhập lại để cập nhật quyền STAFF.</p>
          ) : (
            <Link to={managementPath('hotels')}>Mở quản lý khách sạn</Link>
          ))}
          {detail.status === 'SUSPENDED' && <p>Liên hệ ADMIN để khôi phục đối tác.</p>}
        </section>
      )}
      {editable && (
        <ApplicationForm
          key={`${selected}:${reload}`}
          initial={selected ? detail : null}
          email={user?.email ?? ''}
          saving={saving}
          onSubmit={submit}
        />
      )}
      {!selected && hasPending && !loading && (
        <p>Bạn đã có hồ sơ chờ duyệt. Chọn hồ sơ đó để cập nhật.</p>
      )}
    </main>
  );
}

function ApplicationForm({ initial, email, saving, onSubmit }: {
  initial: ApplicationDetail | null;
  email: string;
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
    <form className="voy-application-form" onSubmit={handleSubmit}>
      <div className="voy-application-sections">
        <div className="voy-application-intro">
          <h2>{initial ? 'Cập nhật hồ sơ đối tác' : 'Thông tin hợp tác'}</h2>
          <p>Điền thông tin pháp nhân và người đại diện. Các mục có dấu * là bắt buộc.</p>
        </div>
        {[
          { title: 'Pháp nhân & giấy phép', description: 'Thông tin doanh nghiệp đứng tên hợp tác.',
            keys: ['legalName', 'taxCode', 'address', 'businessLicenseUrl'] },
          { title: 'Tên đối tác & liên hệ', description: 'Tên hiển thị và kênh tiếp nhận trao đổi.',
            keys: ['name', 'email', 'phone', 'websiteUrl', 'logoUrl'] },
          { title: 'Người đại diện', description: 'Người liên hệ về hồ sơ đăng ký hợp tác.',
            keys: ['representativeName', 'representativePhone'] },
        ].map((group, index) => <section className="voy-application-section" key={group.title}>
          <header><b>{String(index + 1).padStart(2, '0')}</b><div>
            <h3>{group.title}</h3><p>{group.description}</p>
          </div></header>
          <div className="application-grid">
            {fields.filter((field) => group.keys.includes(field.key)).map((field) => (
              <label key={field.key}>
                {field.label}{field.required ? ' *' : ''}
                <input type={field.type ?? 'text'} required={field.required}
                  minLength={field.min} maxLength={field.max} disabled={saving}
                  value={values[field.key]} placeholder={field.type === 'url' ? 'https://…' : field.label}
                  onChange={(event) => setValues((current) => ({
                    ...current, [field.key]: event.target.value,
                  }))} />
              </label>
            ))}
          </div>
        </section>)}
      </div>
      <aside className="voy-application-summary">
        <h2>Sẵn sàng hợp tác cùng VOYNESTA</h2>
        <p>Đã điền {fields.filter((field) => field.required && values[field.key].trim()).length}
          /{fields.filter((field) => field.required).length} mục bắt buộc.</p>
        <ol>
          <li>Gửi hồ sơ doanh nghiệp.</li>
          <li>ADMIN kiểm tra và phản hồi hồ sơ.</li>
          <li>Sau khi được duyệt, tạo khách sạn, hạng phòng và cấu hình vận hành.</li>
        </ol>
        <div className="voy-application-commission"><span>Hoa hồng ban đầu</span><strong>10%</strong>
          <small>Tỷ lệ khi phê duyệt do ADMIN quyết định.</small></div>
        <p>Giấy phép và logo được nhập bằng đường dẫn có sẵn.</p>
        <button type="submit" disabled={saving}>
          {saving ? 'Đang gửi…' : initial?.status === 'REJECTED'
            ? 'Gửi lại để duyệt' : initial ? 'Lưu cập nhật hồ sơ' : 'Gửi hồ sơ xét duyệt →'}
        </button>
      </aside>
    </form>
  );
}