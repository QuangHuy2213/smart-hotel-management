import { usePopupMessage } from '../../components/RealtimeToast';
import { useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { useAuthStore } from '../../stores/auth.store';
import { getApiErrorMessage } from '../../services/auth.service';
import {
  APPLICATION_LABELS,
  getMyPartner,
  getMyPartners,
  saveApplication,
  type ApplicationDetail,
  type MyPartner,
  type PartnerApplication,
} from '../../services/partner.service';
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

  const hasPending = rows.some((row) => row.status === 'PENDING');
  const editable = loaded && !loading && !detailLoading && (
    !selected ? !hasPending : Boolean(detail && detail.id === selected && (
      detail.status === 'PENDING' || detail.status === 'REJECTED'
    ))
  );

  return (
    <main className="partner-application">
      <header>
        <h1>Trở thành đối tác VOYNESTA</h1>
        <p>Gửi hồ sơ để đăng ký quản lý khách sạn trên nền tảng.</p>
      </header>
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
          {detail.status === 'APPROVED' && (
            <>
              <p>Nếu tài khoản còn hiển thị CUSTOMER, hãy đăng xuất rồi đăng nhập lại để cập nhật quyền STAFF.</p>
              <Link to="/admin/hotels">Mở quản lý khách sạn</Link>
            </>
          )}
          {detail.status === 'SUSPENDED' && <p>Liên hệ ADMIN để khôi phục đối tác.</p>}
        </section>
      )}
      {editable && (
        <ApplicationForm
          key={`${selected}:${reload}`}
          initial={detail}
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
    <form onSubmit={handleSubmit}>
      <h2>{initial ? 'Cập nhật hồ sơ' : 'Đăng ký đối tác'}</h2>
      <p>Trường có * là bắt buộc. Hoa hồng ban đầu 10%; tỷ lệ khi duyệt do ADMIN quyết định.</p>
      <div className="application-grid">
        {fields.map((field) => (
          <label key={field.key}>
            {field.label}{field.required ? ' *' : ''}
            <input
              type={field.type ?? 'text'}
              required={field.required}
              minLength={field.min}
              maxLength={field.max}
              disabled={saving}
              value={values[field.key]}
              onChange={(e) => setValues((current) => ({
                ...current, [field.key]: e.target.value,
              }))}
            />
          </label>
        ))}
      </div>
      <p>Giấy phép và logo dùng đường dẫn có sẵn; trang này chưa tải tệp lên.</p>
      
      <button type="submit" disabled={saving}>
        {saving ? 'Đang gửi...' : initial?.status === 'REJECTED'
          ? 'Gửi lại để duyệt' : initial ? 'Cập nhật hồ sơ' : 'Gửi hồ sơ'}
      </button>
    </form>
  );
}