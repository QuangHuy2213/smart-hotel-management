import { Children, isValidElement, useEffect, useId, useRef, useState, type ReactNode, type SelectHTMLAttributes, type OptionHTMLAttributes } from 'react';
import './SearchableHotelSelect.css';

export function normalizeHotelName(value: string): string {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('vi-VN').replace(/đ/g, 'd').trim();
}
function textOf(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(textOf).join('');
  if (isValidElement<{ children?: ReactNode }>(node)) return textOf(node.props.children);
  return '';
}

// One visible control, with a real select retained for the existing change handlers
// and native form values/required validation. Typing never selects a hotel by itself.
export default function SearchableHotelSelect({ children, onChange, disabled, value, id, required, onInvalid, ...props }: SelectHTMLAttributes<HTMLSelectElement>) {
  const generatedId = useId();
  const inputId = id ?? `${generatedId}-input`;
  const listId = `${generatedId}-list`;
  const errorId = `${generatedId}-error`;
  const select = useRef<HTMLSelectElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const root = useRef<HTMLSpanElement>(null);
  const list = useRef<HTMLSpanElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(-1);
  const [invalid, setInvalid] = useState(false);
  const [above, setAbove] = useState(false);
  const options = Children.toArray(children).flatMap(node => isValidElement<OptionHTMLAttributes<HTMLOptionElement>>(node) && node.type === 'option'
    ? [{ value: String(node.props.value ?? textOf(node.props.children)), label: textOf(node.props.children), disabled: Boolean(node.props.disabled) }]
    : []);
  const current = String(value ?? '');
  const selected = options.find(option => option.value === current);
  const placeholder = options.find(option => option.value === '')?.label ?? 'Chọn khách sạn';
  const term = normalizeHotelName(query);
  const shown = options.filter(option => !term || (option.value !== '' && normalizeHotelName(option.label).includes(term)));
  const blocked = Boolean(disabled) || options.length === 0;

  function close() { setOpen(false); setQuery(''); setActive(-1); }
  function show() {
    if (blocked || open) return;
    const bounds = root.current?.getBoundingClientRect();
    setAbove(Boolean(bounds && window.innerHeight - bounds.bottom < 270 && bounds.top > 270));
    setQuery(''); setActive(-1); setOpen(true);
  }
  useEffect(() => {
    if (!open) return;
    function outside(event: PointerEvent) {
      if (!root.current?.contains(event.target as Node)) close();
    }
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [open]);
  useEffect(() => {
    if (blocked) close();
  }, [blocked]);
  useEffect(() => {
    if (current) setInvalid(false);
  }, [current]);
  useEffect(() => {
    const element = list.current?.querySelector<HTMLElement>('[data-active="true"]');
    const menu = list.current;
    if (!element || !menu) return;
    if (element.offsetTop < menu.scrollTop) menu.scrollTop = element.offsetTop;
    else if (element.offsetTop + element.offsetHeight > menu.scrollTop + menu.clientHeight)
      menu.scrollTop = element.offsetTop + element.offsetHeight - menu.clientHeight;
  }, [active, open]);

  function choose(next: string) {
    if (blocked || !options.some(option => option.value === next && !option.disabled)) return;
    if (select.current && next !== current) {
      // React's select onChange listens to the native bubbling change event.
      select.current.value = next;
      select.current.dispatchEvent(new Event('change', { bubbles: true }));
    }
    setInvalid(false);
    close();
  }

  return <span className="hotel-searchable-select" ref={root}>
    <span className="hotel-combo-field">
      <input ref={input} id={inputId} type="text" role="combobox" aria-label={props['aria-label'] ?? 'Tìm hoặc chọn khách sạn'}
        aria-expanded={open && !blocked} aria-controls={listId} aria-autocomplete="list"
        aria-required={required || undefined} aria-invalid={invalid || undefined}
        aria-describedby={invalid ? errorId : props['aria-describedby']}
        aria-activedescendant={open && active >= 0 && shown[active] ? `${listId}-${active}` : undefined}
        autoComplete="off" disabled={blocked} placeholder={open ? 'Nhập tên khách sạn...' : placeholder}
        value={open ? query : current ? (selected?.label ?? 'Khách sạn đã chọn') : ''}
        onFocus={show} onClick={show}
        onBlur={(event) => { if (!root.current?.contains(event.relatedTarget as Node | null)) close(); }}
        onChange={event => { setOpen(true); setQuery(event.target.value); setActive(-1); }}
        onKeyDown={event => {
          if (event.key === 'Escape' && open) { event.preventDefault(); event.stopPropagation(); close(); return; }
          if (event.key === 'Tab') { close(); return; }
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault();
            if (!open) { show(); return; }
            const direction = event.key === 'ArrowDown' ? 1 : -1;
            let next = active < 0 ? (direction === 1 ? 0 : shown.length - 1) : active + direction;
            while (next >= 0 && next < shown.length && shown[next].disabled) next += direction;
            if (next >= 0 && next < shown.length) setActive(next);
          } else if (event.key === 'Enter' && open) {
            event.preventDefault();
            const option = active >= 0 ? shown[active] : shown.find(item => !item.disabled);
            if (option && !option.disabled) choose(option.value);
          } else if (event.key === 'Enter') { event.preventDefault(); show(); }
        }} />
      <button type="button" tabIndex={-1} className="hotel-combo-toggle" aria-label={open ? 'Đóng danh sách khách sạn' : 'Mở danh sách khách sạn'}
        disabled={blocked} onMouseDown={event => event.preventDefault()}
        onClick={event => { event.preventDefault(); if (open) close(); else { input.current?.focus(); show(); } }}>
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path d={open ? 'M6 15l6-6 6 6' : 'M6 9l6 6 6-6'} strokeLinecap="round" strokeLinejoin="round" /></svg>
      </button>
    </span>
    {open && !blocked && <span className={`hotel-combo-menu${above ? ' hotel-combo-menu--above' : ''}`}>
      <span role="status" className="hotel-combo-count">{shown.filter(option => option.value !== '').length} khách sạn</span>
      <span ref={list} id={listId} role="listbox" className="hotel-combo-list" aria-label="Danh sách khách sạn">
        {shown.map((option, index) => <span key={option.value} id={`${listId}-${index}`} role="option"
          aria-selected={option.value === current} aria-disabled={option.disabled || undefined}
          className="hotel-combo-option" data-active={index === active}
          onMouseDown={event => event.preventDefault()}
          onClick={event => { event.preventDefault(); if (!option.disabled) choose(option.value); }}>
          <span>{option.label}</span>{option.value === current && <span aria-hidden="true" className="hotel-combo-check">✓</span>}
        </span>)}
        {!shown.length && <span className="hotel-combo-empty">Không tìm thấy khách sạn phù hợp.</span>}
      </span>
    </span>}
    <select {...props} ref={select} className="hotel-combo-native" tabIndex={-1} aria-hidden="true"
      disabled={disabled} required={required} value={value} onChange={onChange}
      onInvalid={event => { onInvalid?.(event); event.preventDefault(); setInvalid(true); input.current?.focus(); }}>
      {children}
    </select>
    {invalid && <small id={errorId} className="hotel-combo-error">Vui lòng chọn khách sạn.</small>}
  </span>;
}
