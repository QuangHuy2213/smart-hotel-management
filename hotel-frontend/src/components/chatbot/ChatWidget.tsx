
import {
  useEffect,
  useRef,
  useState,
} from 'react';

import type { FormEvent } from 'react';

import { Link, useLocation } from 'react-router-dom';
import axios from 'axios';

import http from '../../api/http';
import { useAuthStore } from '../../stores/auth.store';

import './chatbot.css';

type HotelCard = {
  id: string;
  slug: string;
  name: string;
  address: string;
  imageUrl: string | null;
  price: number;
  rating: number;
  reasons: string[];
  available?: boolean;
  roomType?: string;
  stay?: { checkIn: string; checkOut: string; adults: number; children: number; roomCount: number };
  alternative?: boolean;
  priceKnown?: boolean;
};

type Action =
  | 'support'
  | 'explore'
  | 'recommendations'
  | 'bookings';

type Message = {
  role: 'user' | 'assistant';
  text: string;
  aiAdvice?: string;
  responseMode?: 'gemini' | 'system' | 'fallback';
  hotels?: HotelCard[];
  action?: Action;
  criteria?: string;
  localOnly?: boolean;
  ranking?: string;
  suggestions?: string[];
  productHotel?: { name: string; slug: string };
  products?: { id: string; name: string; unit: string; price: number; inStock: boolean; imageUrl: string | null }[];
};

type Reply = Omit<Message, 'role'>;

const actions: Record<
  Action,
  { to: string; label: string }
> = {
  support: {
    to: '/my-support',
    label: 'Mở hỗ trợ đặt phòng',
  },

  explore: {
    to: '/explore',
    label: 'Khám phá khách sạn',
  },

  recommendations: {
    to: '/recommendations',
    label: 'Xem gợi ý cho bạn',
  },

  bookings: {
    to: '/my-bookings',
    label: 'Xem đơn đặt phòng',
  },
};

const welcome: Message = {
  role: 'assistant',
  text: 'Xin chào! Tôi có thể tư vấn khách sạn theo sở thích, kiểm tra phòng, so sánh khách sạn và xem sản phẩm, dịch vụ. Bạn muốn đến đâu?',
};

const suggestions = [
  'Gợi ý khách sạn phù hợp với tôi',
  'Tìm khách sạn ở Đà Nẵng dưới 1 triệu',
  'Tư vấn chuyến đi Nha Trang cho hai người',
  'Tìm khách sạn tại Nha Trang có hồ bơi',
  'So sánh 2 khách sạn đầu',
  'Hướng dẫn thanh toán VNPay',
];

function newConversationId(): string | undefined {
  if (typeof globalThis.crypto?.randomUUID === 'function') return globalThis.crypto.randomUUID();
  if (!globalThis.crypto?.getRandomValues) return undefined;
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
  return [hex.slice(0,8),hex.slice(8,12),hex.slice(12,16),hex.slice(16,20),hex.slice(20)].join('-');
}

const money = (v: number) =>
  new Intl.NumberFormat('vi-VN', {
    style: 'currency',
    currency: 'VND',
    maximumFractionDigits: 0,
  }).format(v);

export default function ChatWidget() {
  const user = useAuthStore(s => s.user);

  // Không hiển thị cho ADMIN và STAFF
  if (user && user.role !== 'CUSTOMER') {
    return null;
  }

  return (
    <CustomerChat
      key={user?.id ?? 'guest'}
      authenticated={Boolean(user)}
    />
  );
}

function CustomerChat({
  authenticated,
}: {
  authenticated: boolean;
}) {
  const [open, setOpen] = useState(false);
  const location = useLocation();
  const [conversationId, setConversationId] = useState(newConversationId);
  const slug = location.pathname.match(/^\/hotels\/([^/]+)\/?$/)?.[1];
  let hotelSlug: string | undefined;
  try { hotelSlug = slug ? decodeURIComponent(slug) : undefined; } catch { hotelSlug = undefined; }

  const [messages, setMessages] =
    useState<Message[]>([welcome]);

  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);

  const active = useRef<AbortController | null>(
    null,
  );

  const end = useRef<HTMLDivElement>(null);

  const launcher =
    useRef<HTMLButtonElement>(null);

  const field =
    useRef<HTMLInputElement>(null);

  useEffect(
    () => () => active.current?.abort(),
    [],
  );

  // Tự động cuộn xuống tin nhắn mới
  useEffect(() => {
    if (open) {
      end.current?.scrollIntoView({
        block: 'nearest',
      });
    }
  }, [open, messages, busy]);

  useEffect(() => {
    if (open && authenticated) {
      field.current?.focus();
    }
  }, [open, authenticated]);

  const close = () => {
    setOpen(false);
    launcher.current?.focus();
  };

  // Gửi tin nhắn đến Backend
  async function send(raw: string) {
    const text = raw.trim();

    if (
      !text ||
      !authenticated ||
      active.current
    ) {
      return;
    }

    const controller = new AbortController();

    active.current = controller;

    const history = messages
      .filter(m => !m.localOnly)
      .slice(-10)
      .map(m => ({
        role: m.role,
        text: [m.aiAdvice, m.text, m.criteria ? `Điều kiện: ${m.criteria}` : '']
          .filter(Boolean).join('\n').slice(0,1800),
      }));

    setMessages(prev => [
      ...prev,
      {
        role: 'user',
        text,
      },
    ]);

    setDraft('');
    setBusy(true);

    try {
      const { data } = await http.post<Reply>(
        '/chatbot/message',
        {
          message: text,
          history,
          conversationId,
          ...(hotelSlug ? { hotelSlug } : {}),
        },
        {
          timeout: 60000,
          signal: controller.signal,
        },
      );

      if (!controller.signal.aborted) {
        setMessages(prev => [
          ...prev,
          {
            role: 'assistant',
            ...data,
          },
        ]);
      }
    } catch (error) {
      if (controller.signal.aborted) {
        return;
      }

      const serverMessage = axios.isAxiosError(error)
        ? error.response?.data?.message
        : null;

      const message =
        typeof serverMessage === 'string'
          ? serverMessage
          : 'Chưa kết nối được trợ lý AI. Bạn có thể thử lại hoặc mở trang Khám phá.';

      setMessages(prev => [
        ...prev,
        {
          role: 'assistant',
          text: message,
          action: 'explore',
          localOnly: true,
        },
      ]);
    } finally {
      if (active.current === controller) {
        active.current = null;
        setBusy(false);
      }
    }
  }

  function submit(
    e: FormEvent<HTMLFormElement>,
  ) {
    e.preventDefault();
    void send(draft);
  }

  // Bắt đầu hội thoại mới
  function reset() {
    active.current?.abort();
    active.current = null;

    setBusy(false);
    setMessages([welcome]);
    setConversationId(newConversationId());
    setDraft('');

    field.current?.focus();
  }

  return (
    <div className="vn-chat-widget">
      {open && (
        <section
          id="vn-chat-panel"
          className="vn-chat-panel"
          aria-label="Trợ lý Voynesta"
          onKeyDown={e => {
            if (e.key === 'Escape') {
              close();
            }
          }}
        >
          {/* Header */}
          <header className="vn-chat-header">
            <div
              className="vn-chat-mark"
              aria-hidden="true"
            >
              ✦
            </div>

            <div className="vn-chat-heading">
              <strong>
                Voynesta AI Assistant
              </strong>

              <span>
                Trợ lý tìm kiếm và tư vấn lưu trú
              </span>
            </div>

            <button
              type="button"
              title="Hội thoại mới"
              aria-label="Hội thoại mới"
              onClick={reset}
            >
              ↻
            </button>

            <button
              type="button"
              title="Thu nhỏ"
              aria-label="Thu nhỏ chat"
              onClick={close}
            >
              ×
            </button>
          </header>

          {/* Nội dung tin nhắn */}
          <div
            className="vn-chat-messages"
            role="log"
            aria-live="polite"
          >
            {messages.map((m, i) => (
              <div
                key={i}
                className={`vn-chat-turn vn-chat-${m.role}`}
              >
                <span className="vn-chat-speaker">
                  {m.role === 'assistant'
                    ? (m.responseMode === 'gemini' ? 'Voynesta AI' : m.responseMode === 'fallback' ? 'Voynesta · Dự phòng' : 'Voynesta')
                    : 'Bạn'}
                </span>

                {m.aiAdvice && (
                  <div className="vn-chat-bubble vn-chat-ai-advice">{m.aiAdvice}</div>
                )}
                <div className="vn-chat-bubble">
                  {m.text}
                </div>

                {m.responseMode === 'fallback' && (
                  <div className="vn-chat-criteria">AI chưa sẵn sàng cho câu trả lời này. Đang sử dụng tư vấn dự phòng của hệ thống.</div>
                )}

                {m.criteria && (
                  <div className="vn-chat-criteria">
                    {m.criteria}
                  </div>
                )}

                {m.ranking && <small className="vn-chat-ranking">{m.ranking}</small>}

                {/* Danh sách khách sạn */}
                {m.hotels?.map(h => (
                  <Link
                    className="vn-chat-hotel"
                    key={h.id}
                    to={`/hotels/${encodeURIComponent(h.slug)}${h.stay ? '?' + new URLSearchParams({
                      checkIn: h.stay.checkIn, checkOut: h.stay.checkOut, adults: String(h.stay.adults),
                      children: String(h.stay.children), roomCount: String(h.stay.roomCount),
                    }).toString() + '#availability-search' : ''}`}
                    onClick={close}
                  >
                    {h.imageUrl &&
                      /^https?:\/\//i.test(
                        h.imageUrl,
                      ) && (
                        <img
                          src={h.imageUrl}
                          alt=""
                          loading="lazy"
                          referrerPolicy="no-referrer"
                        />
                      )}

                    <div>
                      <strong>
                        {h.name}
                      </strong>

                      <small>
                        {h.address}
                      </small>

                      <span className="vn-chat-price">
                        {h.priceKnown === false ? 'Chưa có giá phù hợp' : `${money(h.price)} / phòng / đêm`}
                      </span>

                      <small>
                        {h.rating > 0
                          ? `★ ${h.rating.toFixed(
                              1,
                            )}/5`
                          : 'Chưa có đánh giá'}

                        {h.available === true ? ' · Có phòng lúc kiểm tra' : h.available === false ? ' · Không có phòng phù hợp theo lịch' : ''}

                      </small>

                      {h.alternative && <small className="vn-chat-alternative">Lựa chọn thay thế</small>}
                      {h.roomType && <small>Hạng phòng: {h.roomType}</small>}
                      {h.reasons.length > 0 && (
                        <small>
                          {h.reasons.join(' · ')}
                        </small>
                      )}

                      <span className="vn-chat-detail">
                        Xem chi tiết →
                      </span>
                    </div>
                  </Link>
                ))}

                {m.productHotel && (
                  <div className="vn-chat-products">
                    <Link className="vn-chat-action" to={`/hotels/${encodeURIComponent(m.productHotel.slug)}#hotel-products-title`} onClick={close}>
                      Xem sản phẩm tại {m.productHotel.name} →
                    </Link>
                    {m.products?.map(p => (
                      <div className="vn-chat-product" key={p.id}>
                        {p.imageUrl && /^https?:\/\//i.test(p.imageUrl) && <img src={p.imageUrl} alt="" loading="lazy" />}
                        <div><strong>{p.name}</strong><span>{money(p.price)} / {p.unit}</span>
                          <small>{p.inStock ? 'Còn hàng' : 'Tạm hết hàng'}</small></div>
                      </div>
                    ))}
                  </div>
                )}
                {m.role === 'assistant' && i === messages.length - 1 && !!m.suggestions?.length && (
                  <div className="vn-chat-followups">
                    {m.suggestions.map(s => <button key={s} type="button" disabled={busy} onClick={() => void send(s)}>{s}</button>)}
                  </div>
                )}

                {m.action && (
                  <Link
                    className="vn-chat-action"
                    to={actions[m.action].to}
                    onClick={close}
                  >
                    {actions[m.action].label} →
                  </Link>
                )}
              </div>
            ))}

            {busy && (
              <div className="vn-chat-turn vn-chat-assistant">
                <div className="vn-chat-bubble">
                  Đang tìm thông tin phù hợp…
                </div>
              </div>
            )}

            <div ref={end} />
          </div>

          {/* Khu vực nhập tin nhắn */}
          {authenticated ? (
            <>
              {messages.length === 1 && (
                <div className="vn-chat-suggestions">
                  {suggestions.map(s => (
                    <button
                      type="button"
                      disabled={busy}
                      key={s}
                      onClick={() => void send(s)}
                    >
                      {s}
                    </button>
                  ))}
                </div>
              )}

              <form
                className="vn-chat-form"
                onSubmit={submit}
              >
                <input
                  ref={field}
                  value={draft}
                  onChange={e =>
                    setDraft(e.target.value)
                  }
                  maxLength={1000}
                  placeholder="Nhập câu hỏi của bạn…"
                  aria-label="Câu hỏi"
                  autoComplete="off"
                />

                <button
                  type="submit"
                  disabled={
                    busy || !draft.trim()
                  }
                  aria-label="Gửi tin nhắn"
                >
                  ➤
                </button>
              </form>

              <div className="vn-chat-note">
                AI hỗ trợ tư vấn. Không nhập mật khẩu
                hoặc thông tin thanh toán. Giá và phòng
                có thể thay đổi.
              </div>
            </>
          ) : (
            <div className="vn-chat-guest">
              Đăng nhập tài khoản khách hàng để
              sử dụng trợ lý AI.

              <Link
                to="/login"
                onClick={close}
              >
                Đăng nhập
              </Link>
            </div>
          )}
        </section>
      )}

      {/* Nút mở Chatbox */}
      <button
        ref={launcher}
        type="button"
        className="vn-chat-launch"
        aria-expanded={open}
        aria-controls={
          open ? 'vn-chat-panel' : undefined
        }
        onClick={() =>
          open ? close() : setOpen(true)
        }
        aria-label={
          open
            ? 'Đóng trợ lý Voynesta'
            : 'Mở trợ lý Voynesta'
        }
      >
        <span aria-hidden="true">
          {open ? '×' : '✦'}
        </span>

        {!open && (
          <span className="vn-chat-launch-label">
            Trợ lý AI
          </span>
        )}
      </button>
    </div>
  );
}
