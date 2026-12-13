import '../styles/business-suite.css';
import { usePopupMessage } from './RealtimeToast';

import { type FormEvent, useEffect, useRef, useState } from 'react';

import { Link, useLocation, useNavigate } from 'react-router-dom';

import { createReview, getHotelReviews, getMyReviews } from '../services/review.service';

import type { HotelReviewsResponse, ReviewSort } from '../services/review.service';

import { useAuthStore } from '../stores/auth.store';

import './HotelReviews.css';

interface HotelReviewsProps {
  hotelId: string;
  onReviewCreated?: () => void | Promise<void>;
}

type ReviewedState = 'checking' | 'yes' | 'no' | 'unavailable';

const PAGE_SIZE = 5;

function getErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'Đã xảy ra lỗi. Vui lòng thử lại.';
}

function formatDate(value: string): string {
  return new Intl.DateTimeFormat('vi-VN', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(new Date(value));
}

function RatingStars({ rating }: { rating: number }) {
  return (
    <span className="hotel-reviews__stars" aria-label={`${rating} trên 5 sao`}>
      {Array.from({
        length: 5,
      }).map((_, index) => (
        <span
          key={index}
          className={
            index < rating ? 'hotel-reviews__star-active' : 'hotel-reviews__star-inactive'
          }
        >
          ★
        </span>
      ))}
    </span>
  );
}

export default function HotelReviews({ hotelId, onReviewCreated }: HotelReviewsProps) {
  const navigate = useNavigate();
  const location = useLocation();

  const accessToken = useAuthStore((state) => state.accessToken);

  const user = useAuthStore((state) => state.user);

  const reviewBookingId = new URLSearchParams(location.search).get('reviewBookingId');

  const [response, setResponse] = useState<HotelReviewsResponse | null>(null);

  const [page, setPage] = useState(1);

  const [ratingFilter, setRatingFilter] = useState<number | 'all'>('all');

  const [sort, setSort] = useState<ReviewSort>('newest');

  const [reloadKey, setReloadKey] = useState(0);

  const [loading, setLoading] = useState(true);

  const [error, setError] = usePopupMessage('error');

  const [reviewedState, setReviewedState] = useState<ReviewedState>('checking');

  const [reviewRating, setReviewRating] = useState(5);

  const [title, setTitle] = useState('');

  const [content, setContent] = useState('');

  const [submitting, setSubmitting] = useState(false);

  const [, setFormError] = usePopupMessage('error');

  const [, setSuccessMessage] = usePopupMessage('success');

  const submittingRef = useRef(false);

  const isCustomer = user?.role === 'CUSTOMER';

  // Danh sách đánh giá công khai.
  useEffect(() => {
    const controller = new AbortController();

    async function loadReviews() {
      setLoading(true);
      setError('');

      try {
        const result = await getHotelReviews(hotelId, {
          page,
          limit: PAGE_SIZE,
          sort,
          rating: ratingFilter === 'all' ? undefined : ratingFilter,
          signal: controller.signal,
        });

        if (controller.signal.aborted) {
          return;
        }

        setResponse(result);
      } catch (caughtError: unknown) {
        if (!controller.signal.aborted) {
          setError(getErrorMessage(caughtError));
        }
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      }
    }

    void loadReviews();

    return () => {
      controller.abort();
    };
  }, [hotelId, page, ratingFilter, sort, reloadKey]);

  // Nếu đi từ booking đã trả phòng,
  // kiểm tra booking đã được đánh giá chưa.
  useEffect(() => {
    const controller = new AbortController();

    if (!reviewBookingId || !accessToken || !isCustomer) {
      setReviewedState('unavailable');
      return;
    }

    setReviewedState('checking');

    async function checkExistingReview() {
      try {
        let currentPage = 1;
        let found = false;

        while (!controller.signal.aborted) {
          const result = await getMyReviews(accessToken!, {
            page: currentPage,
            limit: 50,
            signal: controller.signal,
          });

          found = result.data.some((review) => review.bookingId === reviewBookingId);

          if (found || currentPage >= result.meta.totalPages) {
            break;
          }

          currentPage += 1;
        }

        if (!controller.signal.aborted) {
          setReviewedState(found ? 'yes' : 'no');
        }
      } catch {
        if (!controller.signal.aborted) {
          // Backend vẫn kiểm tra trùng khi POST.
          setReviewedState('unavailable');
        }
      }
    }

    void checkExistingReview();

    return () => {
      controller.abort();
    };
  }, [reviewBookingId, accessToken, isCustomer]);

  // Cuộn tới Reviews khi truy cập bằng
  // đường dẫn từ trang My Bookings.
  useEffect(() => {
    if (location.hash !== '#hotel-reviews') {
      return;
    }

    const frame = window.requestAnimationFrame(() => {
      document.getElementById('hotel-reviews')?.scrollIntoView({
        behavior: 'smooth',
        block: 'start',
      });
    });

    return () => {
      window.cancelAnimationFrame(frame);
    };
  }, [location.hash, hotelId]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();

    if (
      !reviewBookingId ||
      !accessToken ||
      !isCustomer ||
      reviewedState === 'yes' ||
      submittingRef.current
    ) {
      return;
    }

    const trimmedTitle = title.trim();

    const trimmedContent = content.trim();

    if (trimmedTitle.length === 1 || trimmedTitle.length > 160) {
      setFormError('Tiêu đề phải có từ 2 đến 160 ký tự hoặc để trống.');
      return;
    }

    if (trimmedContent.length < 10) {
      setFormError('Nội dung đánh giá phải có ít nhất 10 ký tự.');
      return;
    }

    submittingRef.current = true;
    setSubmitting(true);
    setFormError('');
    setSuccessMessage('');

    try {
      const result = await createReview(
        {
          bookingId: reviewBookingId,
          rating: reviewRating,
          title: trimmedTitle || undefined,
          content: trimmedContent,
        },
        accessToken,
      );

      setSuccessMessage(result.message || 'Gửi đánh giá thành công.');

      setTitle('');
      setContent('');
      setReviewRating(5);
      setReviewedState('yes');

      // Hiển thị đánh giá vừa tạo
      // nếu backend công khai ngay.
      setPage(1);
      setRatingFilter('all');
      setSort('newest');
      setReloadKey((current) => current + 1);

      // Cập nhật rating tại phần đầu trang.
      if (onReviewCreated) {
        void Promise.resolve(onReviewCreated()).catch(() => {
          // Danh sách có thể được tải lại
          // dù phần rating đầu trang lỗi.
        });
      }

      // Xóa bookingId khỏi URL sau khi POST,
      // tránh gửi lại nếu người dùng refresh.
      const params = new URLSearchParams(location.search);

      params.delete('reviewBookingId');

      const query = params.toString();

      navigate(`${location.pathname}${query ? `?${query}` : ''}#hotel-reviews`, {
        replace: true,
      });
    } catch (caughtError: unknown) {
      setFormError(getErrorMessage(caughtError));
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  }

  const reviews = response?.data ?? [];

  const meta = response?.meta ?? null;

  return (
    <section id="hotel-reviews" className="hotel-reviews">
      <div className="hotel-reviews__heading">
        <div>
          <p className="hotel-reviews__eyebrow">TRẢI NGHIỆM KHÁCH HÀNG</p>

          <h2>Đánh giá khách sạn</h2>

          <p>Nhận xét từ những khách đã lưu trú tại khách sạn.</p>
        </div>

        <div className="hotel-reviews__summary">
          {response && response.hotel.reviewCount > 0 ? (
            <>
              <strong>{Number(response.hotel.averageRating).toFixed(1)}<span> / 5</span></strong>
              <RatingStars rating={Math.round(Number(response.hotel.averageRating))} />
              <small>{response.hotel.reviewCount} đánh giá</small>
            </>
          ) : (
            <small className="hotel-reviews__empty-summary">
              {response ? 'Chưa có đánh giá' : loading ? 'Đang tải đánh giá…' : 'Chưa tải được đánh giá'}
            </small>
          )}
        </div>
      </div>

      {reviewBookingId && isCustomer && accessToken && (
        <div className="hotel-reviews__form-card">
          {reviewedState === 'checking' ? (
            <p>Đang kiểm tra lịch sử đánh giá...</p>
          ) : reviewedState === 'yes' ? (
            <>
              <h3>Booking đã được đánh giá</h3>

              <p>Mỗi booking chỉ được tạo một đánh giá.</p>

              <Link to="/my-bookings">Quay lại đơn đặt phòng</Link>
            </>
          ) : (
            <>
              <h3>Viết đánh giá của bạn</h3>

              <p>
                Đánh giá chỉ được chấp nhận khi booking thuộc tài khoản của bạn và đã trả
                phòng.
              </p>

              <form
                onSubmit={(event) => {
                  void handleSubmit(event);
                }}
              >
                <label htmlFor="review-rating">Số sao</label>

                <select
                  id="review-rating"
                  value={reviewRating}
                  onChange={(event) => setReviewRating(Number(event.target.value))}
                  disabled={submitting}
                >
                  <option value={5}>5 sao — Rất tốt</option>

                  <option value={4}>4 sao — Tốt</option>

                  <option value={3}>3 sao — Bình thường</option>

                  <option value={2}>2 sao — Chưa tốt</option>

                  <option value={1}>1 sao — Không hài lòng</option>
                </select>

                <label htmlFor="review-title">Tiêu đề (không bắt buộc)</label>

                <input
                  id="review-title"
                  type="text"
                  maxLength={160}
                  value={title}
                  onChange={(event) => setTitle(event.target.value)}
                  disabled={submitting}
                  placeholder="Ví dụ: Kỳ nghỉ tuyệt vời"
                />

                <label htmlFor="review-content">Nội dung đánh giá</label>

                <textarea
                  id="review-content"
                  rows={5}
                  minLength={10}
                  value={content}
                  onChange={(event) => setContent(event.target.value)}
                  disabled={submitting}
                  placeholder="Chia sẻ trải nghiệm thực tế của bạn..."
                  required
                />

                <button type="submit" disabled={submitting}>
                  {submitting ? 'Đang gửi...' : 'Gửi đánh giá'}
                </button>
              </form>
            </>
          )}
        </div>
      )}

      {reviewBookingId && !accessToken && (
        <div className="hotel-reviews__form-card">
          <p>Vui lòng đăng nhập để viết đánh giá.</p>

          <Link
            to="/login"
            state={{
              from: location.pathname + location.search + location.hash,
            }}
          >
            Đăng nhập
          </Link>
        </div>
      )}

      {!reviewBookingId && isCustomer && (
        <div className="hotel-reviews__write-hint">
          Đã lưu trú tại đây?{' '}
          <Link to="/my-bookings">Xem đơn đã trả phòng để viết đánh giá</Link>
        </div>
      )}

      <div className="hotel-reviews__toolbar">
        <label>
          Lọc số sao
          <select
            value={ratingFilter}
            onChange={(event) => {
              const value = event.target.value;

              setRatingFilter(value === 'all' ? 'all' : Number(value));

              setPage(1);
            }}
          >
            <option value="all">Tất cả</option>

            {[5, 4, 3, 2, 1].map((rating) => (
              <option key={rating} value={rating}>
                {rating} sao
              </option>
            ))}
          </select>
        </label>

        <label>
          Sắp xếp
          <select
            value={sort}
            onChange={(event) => {
              setSort(event.target.value as ReviewSort);

              setPage(1);
            }}
          >
            <option value="newest">Mới nhất</option>

            <option value="oldest">Cũ nhất</option>

            <option value="highest">Sao cao nhất</option>

            <option value="lowest">Sao thấp nhất</option>
          </select>
        </label>
      </div>

      {loading && <div className="hotel-reviews__state">Đang tải đánh giá...</div>}

      {!loading && !error && reviews.length === 0 && (
        <div className="hotel-reviews__state">{response?.hotel.reviewCount === 0 ? 'Khách sạn chưa có đánh giá từ khách lưu trú.' : 'Chưa có đánh giá phù hợp.'}</div>
      )}

      {!loading && reviews.length > 0 && (
        <div className="hotel-reviews__list">
          {reviews.map((review) => (
            <article key={review.id} className="hotel-reviews__item">
              <div className="hotel-reviews__item-top">
                <div className="hotel-reviews__author">
                  {review.user.avatarUrl ? (
                    <img src={review.user.avatarUrl} alt="" />
                  ) : (
                    <span>{(review.user.fullName ?? 'K').charAt(0).toUpperCase()}</span>
                  )}

                  <div>
                    <strong>{review.user.fullName ?? 'Khách lưu trú'}</strong>

                    <small>{formatDate(review.createdAt)}</small>
                  </div>
                </div>

                <RatingStars rating={review.rating} />
              </div>

              {review.roomType && (
                <p className="hotel-reviews__room">Hạng phòng: {review.roomType.name}</p>
              )}

              {review.title && <h3>{review.title}</h3>}

              <p className="hotel-reviews__content">{review.content}</p>
              {review.replyContent && (
                <div className="biz-review-reply">
                  <strong>Phản hồi từ khách sạn</strong>
                  {review.replyContent}
                </div>
              )}
            </article>
          ))}
        </div>
      )}

      {meta && meta.totalPages > 1 && (
        <nav className="hotel-reviews__pagination" aria-label="Phân trang đánh giá">
          <button
            type="button"
            disabled={loading || page <= 1}
            onClick={() => setPage((current) => Math.max(1, current - 1))}
          >
            Trang trước
          </button>

          <span>
            Trang {meta.page}/{meta.totalPages}
          </span>

          <button
            type="button"
            disabled={loading || page >= meta.totalPages}
            onClick={() => setPage((current) => current + 1)}
          >
            Trang sau
          </button>
        </nav>
      )}
    </section>
  );
}