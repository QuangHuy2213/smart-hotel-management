import { useEffect, useRef, useState } from 'react';
import { displayLocalDate, parseLocalDate } from './vietnam-date';
import './VietnamDateField.css';

type Props = { id?: string; value: string; onChange: (value: string) => void; disabled?: boolean; required?: boolean; min?: string; max?: string; withTime?: boolean };
export default function VietnamDateField({ id, value, onChange, disabled, required, min, max, withTime = false }: Props) {
  const [draft, setDraft] = useState(() => displayLocalDate(value));
  const lastEmitted = useRef(value);
  const text = useRef<HTMLInputElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (value !== lastEmitted.current) {
      lastEmitted.current = value;
      setDraft(displayLocalDate(value));
    }
  }, [value]);
  const parsed = parseLocalDate(draft, withTime);
  const invalid = Boolean(draft && (!parsed || (min && parsed < min) || (max && parsed > max)));
  useEffect(() => {
    text.current?.setCustomValidity(invalid ? 'Ngày hoặc giờ không hợp lệ, hãy kiểm tra lại.' : '');
  }, [invalid]);
  function change(raw: string) {
    setDraft(raw);
    const parsedValue = parseLocalDate(raw, withTime);
    const valid = parsedValue;
    lastEmitted.current = valid;
    onChange(valid);
  }
  return <span className="vn-date-field">
    <input id={id} ref={text} type="text" value={draft} disabled={disabled} required={required}
      placeholder={withTime ? 'dd/mm/yyyy HH:mm' : 'dd/mm/yyyy'} maxLength={withTime ? 16 : 10}
      autoComplete="off" aria-invalid={invalid} onChange={e => change(e.target.value)} />
    <span className="vn-date-picker-slot">
      <button type="button" title="Chọn ngày" aria-label="Mở lịch chọn ngày" disabled={disabled} onClick={() => {
        try { picker.current?.showPicker(); } catch { picker.current?.focus(); }
      }}><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true"><rect x="3" y="5" width="18" height="16" rx="3"/><path d="M7 3v4M17 3v4M3 10h18"/></svg></button>
      <input ref={picker} className="vn-date-native" aria-label="Lịch chọn ngày" tabIndex={-1} type={withTime ? 'datetime-local' : 'date'}
        value={value} min={min} max={max} disabled={disabled} onChange={e => change(displayLocalDate(e.target.value))} />
    </span>
  </span>;
}
