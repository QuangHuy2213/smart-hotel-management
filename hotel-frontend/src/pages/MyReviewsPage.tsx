
import { confirmPopup, usePopupMessage } from '../components/RealtimeToast';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  deleteReview,
  getMyReviews,
  updateReview,
} from '../services/review.service';
import type {
  HotelReview,
  MyReviewsResponse,
  ReviewSort,
  ReviewStatus,
  UpdateReviewInput,
} from '../services/review.service';
import { useAuthStore } from '../stores/auth.store';
import './MyReviewsPage.css';

const PAGE_SIZE = 10;
const statusLabels: Record<ReviewStatus, string> = {
  PENDING: 'Chờ duyệt',
  PUBLISHED: 'Đang hiển thị',
  HIDDEN: 'Đã ẩn',
};

function formatDate(value: string): string {
  return new Intl.DateTimeFormat('vi-VN', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(new Date(value));
}

function getErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'Không thể thực hiện thao tác.';
}

function RatingStars({ rating }: { rating: number }) {
  return (
    <span className="my-reviews__stars" aria-label={`${rating}/5 sao`}>
      {Array.from({ length: 5 }).map((_, index) => (
        <span
          key={index}
          className={
            index < rating
              ? 'my-reviews__star-active'
              : 'my-reviews__star-inactive'
          }
        >
          ★
        </span>
      ))}
    </span>
  );
}

export default function MyReviewsPage() {
  const accessToken = useAuthStore((state) => state.accessToken);
  const [response, setResponse] = useState<MyReviewsResponse | null>(null);
  const [page, setPage] = useState(1);
  const [sort, setSort] = useState<ReviewSort>('newest');
  const [ratingFilter, setRatingFilter] = useState<number | 'all'>('all');
  const [reloadKey, setReloadKey] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = usePopupMessage('error');
  const [, setNotice] = usePopupMessage('success');
  const [editingReviewId, setEditingReviewId] = useState<string | null>(null);
  const [editingRating, setEditingRating] = useState(5);
  const [editingTitle, setEditingTitle] = useState('');
  const [editingContent, setEditingContent] = useState('');
  const [saving, setSaving] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [, setFormError] = usePopupMessage('error');
  const mutationRef = useRef(false);

  useEffect(() => {
    if (!accessToken) {
      setResponse(null);
      setLoading(false);
      return;
    }

    const controller = new AbortController();

    async function loadReviews() {
      setLoading(true);
      setError('');

      try {
        const result = await getMyReviews(accessToken!, {
          page,
          limit: PAGE_SIZE,
          sort,
          rating: ratingFilter === 'all' ? undefined : ratingFilter,
          signal: controller.signal,
        });

        if (controller.signal.aborted) return;

        setResponse(result);

        if (
          result.data.length === 0 &&
          page > 1 &&
          result.meta.totalPages < page
        ) {
          setPage(Math.max(1, result.meta.totalPages));
        }
      } catch (caughtError: unknown) {
        if (!controller.signal.aborted) {
          setResponse(null);
          setError(getErrorMessage(caughtError));
        }
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }

    void loadReviews();
    return () => controller.abort();
  }, [accessToken, page, sort, ratingFilter, reloadKey]);

  function startEditing(review: HotelReview) {
    if (mutationRef.current) return;
    setEditingReviewId(review.id);
    setEditingRating(review.rating);
    setEditingTitle(review.title ?? '');
    setEditingContent(review.content);
    setFormError('');
    setNotice('');
  }

  function cancelEditing() {
    if (mutationRef.current) return;
    setEditingReviewId(null);
    setFormError('');
  }

  function refreshReviews() {
    setReloadKey((current) => current + 1);
  }

  async function handleSave(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (!accessToken || !editingReviewId || mutationRef.current) return;

    const trimmedTitle = editingTitle.trim();
    const trimmedContent = editingContent.trim();

    if (trimmedTitle.length === 1 || trimmedTitle.length > 160) {
      setFormError('Tiêu đề phải có từ 2 đến 160 ký tự.');
      return;
    }
    if (trimmedContent.length < 10) {
      setFormError('Nội dung phải có ít nhất 10 ký tự.');
      return;
    }

    const input: UpdateReviewInput = {
      rating: editingRating,
      content: trimmedContent,
    };

    if (trimmedTitle) input.title = trimmedTitle;

    mutationRef.current = true;
    setSaving(true);
    setFormError('');
    setNotice('');

    try {
      const result = await updateReview(editingReviewId, input, accessToken);
      setEditingReviewId(null);
      setNotice(result.message || 'Đã cập nhật đánh giá.');
      refreshReviews();
    } catch (caughtError: unknown) {
      setFormError(getErrorMessage(caughtError));
    } finally {
      mutationRef.current = false;
      setSaving(false);
    }
  }

  async function handleDelete(review: HotelReview): Promise<void> {
    if (!accessToken || mutationRef.current) return;

    const confirmed = await confirmPopup(
      `Bạn có chắc muốn xóa đánh giá về "${review.hotel.name}"? Thao tác này không thể hoàn tác.`,
    );
    if (!confirmed) return;

    mutationRef.current = true;
    setDeletingId(review.id);
    setError('');
    setNotice('');

    try {
      const result = await deleteReview(review.id, accessToken);
      if (editingReviewId === review.id) setEditingReviewId(null);
      setNotice(result.message || 'Đã xóa đánh giá.');

      if (response?.data.length === 1 && page > 1) {
        setPage((current) => current - 1);
      } else {
        refreshReviews();
      }
    } catch (caughtError: unknown) {
      setError(getErrorMessage(caughtError));
    } finally {
      mutationRef.current = false;
      setDeletingId(null);
    }
  }

  function changeRatingFilter(value: string) {
    setRatingFilter(value === 'all' ? 'all' : Number(value));
    setPage(1);
    setResponse(null);
    setEditingReviewId(null);
    setNotice('');
  }

  function changeSort(value: string) {
    setSort(value as ReviewSort);
    setPage(1);
    setResponse(null);
    setEditingReviewId(null);
  }

  const reviews = response?.data ?? [];
  const meta = response?.meta ?? null;

  return (
    <main className="my-reviews-page voy-customer-page voy-reviews-page">
      <div className="my-reviews-container">
        <div className="my-reviews-heading">
          <div>
            <Link to="/my-bookings" className="my-reviews-back">
              ← Đơn đặt phòng
            </Link>
            <p className="my-reviews-eyebrow">
              VOYNESTA · NHẬT KÝ TRẢI NGHIỆM
            </p>
            <h1>Đánh giá của tôi</h1>
            <p>Xem lại và quản lý những trải nghiệm bạn đã chia sẻ.</p>
          </div>
          <div className="my-reviews-total">
            <span>Tổng đánh giá</span>
            <strong>{meta?.total ?? '—'}</strong>
          </div>
        </div>

        <div className="my-reviews-toolbar">
          <label>
            Số sao
            <select
              value={ratingFilter}
              disabled={saving || deletingId !== null}
              onChange={(event) => changeRatingFilter(event.target.value)}
            >
              <option value="all">Tất cả</option>
              {[5, 4, 3, 2, 1].map((rating) => (
                <option key={rating} value={rating}>{rating} sao</option>
              ))}
            </select>
          </label>

          <label>
            Sắp xếp
            <select
              value={sort}
              disabled={saving || deletingId !== null}
              onChange={(event) => changeSort(event.target.value)}
            >
              <option value="newest">Mới nhất</option>
              <option value="oldest">Cũ nhất</option>
              <option value="highest">Sao cao nhất</option>
              <option value="lowest">Sao thấp nhất</option>
            </select>
          </label>

          <button
            type="button"
            className="my-reviews-refresh"
            disabled={loading || saving || deletingId !== null}
            onClick={refreshReviews}
          >
            Làm mới
          </button>
        </div>

        {loading && (
          <div className="my-reviews-state" role="status">
            Đang tải đánh giá...
          </div>
        )}

        {!loading && !error && reviews.length === 0 && (
          <div className="my-reviews-empty">
            <span aria-hidden="true">☆</span>
            <h2>Chưa có đánh giá phù hợp</h2>
            <p>
              Sau khi hoàn tất lưu trú, bạn có thể đánh giá
              trực tiếp từ đơn đặt phòng.
            </p>
            <Link to="/my-bookings">Xem đơn đặt phòng</Link>
          </div>
        )}

        {!loading && reviews.length > 0 && (
          <div className="my-reviews-list">
            {reviews.map((review) => (
              <article className="my-review-card" key={review.id}>
                <div className="my-review-card__heading">
                  <div>
                    <Link
                      to={`/hotels/${review.hotel.slug}#hotel-reviews`}
                      className="my-review-card__hotel"
                    >
                      {review.hotel.name}
                    </Link>
                    <p>Booking: {review.bookingId}</p>
                    {review.roomType && (
                      <p>Hạng phòng: {review.roomType.name}</p>
                    )}
                  </div>

                  <span
                    className={
                      `my-review-card__status ` +
                      `my-review-card__status--${review.status.toLowerCase()}`
                    }
                  >
                    {statusLabels[review.status]}
                  </span>
                </div>

                {editingReviewId === review.id ? (
                  <form
                    className="my-review-card__form"
                    onSubmit={(event) => void handleSave(event)}
                  >
                    <h3>Chỉnh sửa đánh giá</h3>
                    <label htmlFor="edit-review-rating">Số sao</label>
                    <select
                      id="edit-review-rating"
                      value={editingRating}
                      disabled={saving}
                      onChange={(event) => setEditingRating(Number(event.target.value))}
                    >
                      {[5, 4, 3, 2, 1].map((rating) => (
                        <option key={rating} value={rating}>{rating} sao</option>
                      ))}
                    </select>

                    <label htmlFor="edit-review-title">Tiêu đề</label>
                    <input
                      id="edit-review-title"
                      type="text"
                      maxLength={160}
                      value={editingTitle}
                      disabled={saving}
                      placeholder="Tiêu đề đánh giá"
                      onChange={(event) => setEditingTitle(event.target.value)}
                    />
                    <small>Để trống để giữ nguyên tiêu đề cũ.</small>

                    <label htmlFor="edit-review-content">Nội dung đánh giá</label>
                    <textarea
                      id="edit-review-content"
                      rows={5}
                      minLength={10}
                      value={editingContent}
                      disabled={saving}
                      required
                      onChange={(event) => setEditingContent(event.target.value)}
                    />

                    <div className="my-review-card__buttons">
                      <button
                        type="submit"
                        className="my-review-card__save"
                        disabled={saving}
                      >
                        {saving ? 'Đang lưu...' : 'Lưu thay đổi'}
                      </button>
                      <button
                        type="button"
                        disabled={saving}
                        onClick={cancelEditing}
                      >
                        Hủy
                      </button>
                    </div>
                  </form>
                ) : (
                  <>
                    <div className="my-review-card__rating">
                      <RatingStars rating={review.rating} />
                      <time dateTime={review.createdAt}>
                        {formatDate(review.createdAt)}
                      </time>
                    </div>

                    {review.title && <h3>{review.title}</h3>}
                    <p className="my-review-card__content">{review.content}</p>

                    <div className="my-review-card__buttons">
                      <button
                        type="button"
                        className="my-review-card__edit"
                        disabled={saving || deletingId !== null}
                        onClick={() => startEditing(review)}
                      >
                        Chỉnh sửa
                      </button>
                      <button
                        type="button"
                        className="my-review-card__delete"
                        disabled={saving || deletingId !== null}
                        onClick={() => void handleDelete(review)}
                      >
                        {deletingId === review.id ? 'Đang xóa...' : 'Xóa đánh giá'}
                      </button>
                    </div>
                  </>
                )}
              </article>
            ))}
          </div>
        )}

        {meta && meta.totalPages > 1 && (
          <nav className="my-reviews-pagination" aria-label="Phân trang đánh giá">
            <button
              type="button"
              disabled={loading || saving || deletingId !== null || page <= 1}
              onClick={() => {
                setPage((current) => Math.max(1, current - 1));
                setEditingReviewId(null);
              }}
            >
              Trang trước
            </button>
            <span>Trang {meta.page}/{meta.totalPages}</span>
            <button
              type="button"
              disabled={
                loading ||
                saving ||
                deletingId !== null ||
                page >= meta.totalPages
              }
              onClick={() => {
                setPage((current) => current + 1);
                setEditingReviewId(null);
              }}
            >
              Trang sau
            </button>
          </nav>
        )}
      </div>
    </main>
  );
}
