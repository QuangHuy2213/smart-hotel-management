import './QualityPage.css';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useAuthStore } from '../stores/auth.store';
import {
  BusinessHeading,
  BusinessMetric,
  BusinessPager,
  BusinessRangeFields,
  businessTime,
  defaultBusinessRange,
} from '../components/BusinessShared';
import { notifyPopup, PopupDialog } from '../components/RealtimeToast';
import { getAdminApiError } from '../admin/services/admin.service';
import {
  getQualityReport,
  replyToReview,
  type QualityResponse,
  type QualityReview,
  type RangeQuery,
} from '../services/business.service';
const sentiment: Record<string, string> = {
  POSITIVE: 'Tích cực',
  NEGATIVE: 'Cần quan tâm',
  NEUTRAL: 'Trung tính',
};
export default function QualityPage() {
  const actor = useAuthStore((s) => s.user),
    staff = actor?.role === 'STAFF';
  const [draft, setDraft] = useState<RangeQuery>(defaultBusinessRange),
    [query, setQuery] = useState<RangeQuery>(defaultBusinessRange);
  const [rating, setRating] = useState(''),
    [unanswered, setUnanswered] = useState(false),
    [filter, setFilter] = useState({ rating: '', unanswered: false });
  const [data, setData] = useState<QualityResponse | null>(null),
    [page, setPage] = useState(1),
    [reload, setReload] = useState(0),
    [loading, setLoading] = useState(true),
    [busy, setBusy] = useState(false);
  const [target, setTarget] = useState<QualityReview | null>(null),
    [content, setContent] = useState('');
  const lock = useRef(false);
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setData(null);
    void getQualityReport(
      {
        ...query,
        page,
        rating: filter.rating ? Number(filter.rating) : undefined,
        unanswered: filter.unanswered ? 'true' : undefined,
      },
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
  async function reply(event: FormEvent) {
    event.preventDefault();
    if (!target || lock.current) return;
    lock.current = true;
    setBusy(true);
    try {
      const result = await replyToReview(target.id, {
        content: content.trim(),
        expectedRevision: target.replyRevision,
        expectedUpdatedAt: target.updatedAt,
      });
      notifyPopup(result.message, { kind: 'success' });
      setTarget(null);
      setReload((v) => v + 1);
    } catch (error: unknown) {
      notifyPopup(getAdminApiError(error), { kind: 'error' });
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return (
    <main className="biz-page pms-page pms-quality">
      <BusinessHeading
        eyebrow="VOYNESTA · TRẢI NGHIỆM KHÁCH HÀNG"
        title="Chất lượng & phản hồi"
        description="Lắng nghe đánh giá, nhận biết nhóm vấn đề và phản hồi khách lưu trú."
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
          setFilter({ rating, unanswered });
        }}
      >
        <BusinessRangeFields value={draft} onChange={setDraft} />
        <label>
          Điểm đánh giá
          <select value={rating} onChange={(e) => setRating(e.target.value)}>
            <option value="">Tất cả mức điểm</option>
            {[5, 4, 3, 2, 1].map((n) => (
              <option value={n} key={n}>
                {n} sao
              </option>
            ))}
          </select>
        </label>
        <label className="biz-check">
          <input
            type="checkbox"
            checked={unanswered}
            onChange={(e) => setUnanswered(e.target.checked)}
          />
          Chưa phản hồi
        </label>
        <button className="biz-primary" disabled={loading} type="submit">
          Áp dụng
        </button>
      </form>
      {loading ? (
        <div className="biz-empty" role="status">
          Đang phân tích phản hồi…
        </div>
      ) : (
        data && (
          <>
            <div className="biz-metrics">
              <BusinessMetric
                label="ĐÁNH GIÁ CÔNG KHAI"
                value={String(data.summary.total)}
              />
              <BusinessMetric
                label="ĐIỂM BÌNH QUÂN"
                value={`${data.summary.average.toFixed(2)} / 5`}
                note={`Trên ${data.summary.analyzed} đánh giá phân tích`}
              />
              <BusinessMetric
                label="PHẢN ÁNH CẦN QUAN TÂM"
                value={String(data.summary.negative)}
                note="Theo điểm sao và từ khóa"
              />
              <BusinessMetric
                label="CHƯA PHẢN HỒI"
                value={String(data.summary.unanswered)}
                note="Trong tập đánh giá được phân tích"
              />
            </div>
            <div className="pms-quality-workspace">
            <section className="biz-panel">
              <div className="biz-panel-head">
                <h2>Nhóm nội dung khách nhắc đến</h2>
                <span className="biz-badge">
                  {data.summary.analyzed} đánh giá gần nhất
                </span>
              </div>
              <div className="biz-panel-body">
                {data.summary.topics.map((topic) => (
                  <div className="biz-topic-row" key={topic.name}>
                    <span>{topic.name}</span>
                    <div className="biz-topic-bar">
                      <span
                        style={{
                          width: `${(topic.count / Math.max(1, data.summary.analyzed)) * 100}%`,
                        }}
                      />
                    </div>
                    <small>
                      {topic.count} lượt · {topic.negative} cần xem
                    </small>
                  </div>
                ))}
                {!data.summary.topics.length && <p>Chưa có đủ nội dung để phân nhóm.</p>}
                <p className="biz-note">
                  {data.method}{' '}
                  {data.summary.sampled &&
                    'Phân tích tối đa 5.000 đánh giá gần nhất trong kỳ.'}
                </p>
              </div>
            </section>
            <section className="biz-panel">
              <div className="biz-panel-head">
                <h2>Đánh giá từ khách lưu trú</h2>
                <span className="biz-badge">{data.meta.total} kết quả</span>
              </div>
              {!data.data.length ? (
                <div className="biz-empty">Chưa có đánh giá phù hợp bộ lọc.</div>
              ) : (
                data.data.map((review) => (
                  <article className="biz-review" key={review.id}>
                    <div className="biz-review-top">
                      <div>
                        <div className="biz-review-stars">
                          {'★'.repeat(review.rating)}
                          {'☆'.repeat(5 - review.rating)}
                        </div>
                        <h3>
                          {review.user.fullName} · {review.hotel.name}
                        </h3>
                        <small className="biz-muted">
                          {businessTime(review.createdAt)}
                        </small>
                      </div>
                      <span
                        className={`biz-badge ${review.analysis.sentimentLabel === 'NEGATIVE' ? 'biz-badge--red' : review.analysis.sentimentLabel === 'POSITIVE' ? 'biz-badge--green' : ''}`}
                      >
                        {sentiment[review.analysis.sentimentLabel] ?? 'Chưa phân loại'}
                      </span>
                    </div>
                    {review.title && <h3>{review.title}</h3>}
                    <p className="biz-review-content">{review.content}</p>
                    <div className="biz-reasons">
                      {review.analysis.topics.map((topic) => (
                        <span key={topic}>{topic}</span>
                      ))}
                    </div>
                    {review.replyContent && (
                      <div className="biz-review-reply">
                        <strong>
                          Phản hồi từ khách sạn · {businessTime(review.repliedAt)}
                        </strong>
                        {review.replyContent}
                      </div>
                    )}
                    {staff && (
                      <div className="biz-actions" style={{ marginTop: 16 }}>
                        <button
                          className="biz-primary"
                          disabled={busy}
                          onClick={() => {
                            setTarget(review);
                            setContent(review.replyContent ?? '');
                          }}
                        >
                          {review.replyContent
                            ? 'Cập nhật phản hồi'
                            : 'Trả lời khách hàng'}
                        </button>
                      </div>
                    )}
                  </article>
                ))
              )}
              <BusinessPager meta={data.meta} busy={busy || loading} onPage={setPage} />
            </section>
            </div>
          </>
        )
      )}
      {target && (
        <PopupDialog
          title="Phản hồi đánh giá của khách"
          busy={busy}
          onClose={() => setTarget(null)}
        >
          <div className="biz-page biz-dialog-surface">
            <p className="biz-review-content">{target.content}</p>
            <form className="biz-dialog-form" onSubmit={(e) => void reply(e)}>
              <label>
                Phản hồi từ khách sạn
                <textarea
                  required
                  minLength={5}
                  maxLength={3000}
                  rows={6}
                  value={content}
                  disabled={busy}
                  onChange={(e) => setContent(e.target.value)}
                  placeholder="Cảm ơn khách, ghi nhận vấn đề và hướng xử lý cụ thể…"
                />
              </label>
              <div className="biz-actions">
                <button type="button" disabled={busy} onClick={() => setTarget(null)}>
                  Đóng
                </button>
                <button type="submit" className="biz-primary" disabled={busy}>
                  Đăng phản hồi
                </button>
              </div>
            </form>
          </div>
        </PopupDialog>
      )}
    </main>
  );
}