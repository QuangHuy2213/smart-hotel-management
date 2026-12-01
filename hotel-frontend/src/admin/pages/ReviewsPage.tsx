import { confirmPopup, usePopupMessage } from '../../components/RealtimeToast';
import {
  type FormEvent,
  useEffect,
  useRef,
  useState,
} from 'react';

import { createPortal } from 'react-dom';

import {
  getAdminApiError,
} from '../services/admin.service';

import {
  getAdminHotels,
  type AdminHotelListResponse,
} from '../services/hotel-admin.service';

import {
  getAdminReviews,
  hideAdminReview,
  publishAdminReview,
  type AdminReview,
  type AdminReviewStatus,
  type ReviewListResponse,
  type ReviewSort,
} from '../services/review-admin.service';

import './ReviewsPage.css';

/* =========================================
   CONSTANTS
   ========================================= */

const REVIEW_PAGE_SIZE = 10;

const HOTEL_PAGE_SIZE = 20;

const SORT_OPTIONS: {
  value: ReviewSort;
  label: string;
}[] = [
  {
    value: 'newest',
    label: 'Mới nhất',
  },
  {
    value: 'oldest',
    label: 'Cũ nhất',
  },
  {
    value: 'highest',
    label: 'Số sao cao nhất',
  },
  {
    value: 'lowest',
    label: 'Số sao thấp nhất',
  },
];

/* =========================================
   HELPERS
   ========================================= */

function formatReviewDate(
  value: string | null,
): string {
  if (!value) {
    return '—';
  }

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    return '—';
  }

  return date.toLocaleString('vi-VN');
}

function getReviewStatusLabel(
  status: string,
): string {
  switch (status) {
    case 'PUBLISHED':
      return 'Công khai';

    case 'HIDDEN':
      return 'Đã ẩn';

    default:
      return status;
  }
}

/*
 * Dùng hàm kiểm tra kiểu thay vì
 * ép kiểu trực tiếp trong JSX.
 */
function isReviewSort(
  value: string,
): value is ReviewSort {
  return (
    value === 'newest' ||
    value === 'oldest' ||
    value === 'highest' ||
    value === 'lowest'
  );
}

function isReviewStatus(
  value: string,
): value is AdminReviewStatus {
  return (
    value === 'PUBLISHED' ||
    value === 'HIDDEN'
  );
}

/* =========================================
   STARS
   ========================================= */

function ReviewStars({
  rating,
}: {
  rating: number;
}) {
  const stars = Math.max(
    0,
    Math.min(
      5,
      Math.round(rating),
    ),
  );

  return (
    <span
      className="admin-reviews-stars"
      aria-label={`${rating} trên 5 sao`}
    >
      {'★'.repeat(stars)}
      {'☆'.repeat(5 - stars)}
    </span>
  );
}

/* =========================================
   MAIN COMPONENT
   ========================================= */

export default function ReviewsPage() {
  /* =======================================
     HOTEL STATES
     ======================================= */

  const [hotels, setHotels] =
    useState<AdminHotelListResponse | null>(
      null,
    );

  const [hotelPage, setHotelPage] =
    useState(1);

  const [
    hotelSearchInput,
    setHotelSearchInput,
  ] = useState('');

  const [hotelSearch, setHotelSearch] =
    useState('');

  const [
    selectedHotelId,
    setSelectedHotelId,
  ] = useState('');

  const [
    selectedHotelName,
    setSelectedHotelName,
  ] = useState('');

  const [
    hotelLoading,
    setHotelLoading,
  ] = useState(false);

  const [
    ,
    setHotelError,
  ] = usePopupMessage('error');

  /* =======================================
     REVIEW FILTER STATES
     ======================================= */

  const [searchInput, setSearchInput] =
    useState('');

  const [search, setSearch] =
    useState('');

  const [rating, setRating] =
    useState('');

  const [status, setStatus] =
    useState<'' | AdminReviewStatus>(
      '',
    );

  const [sort, setSort] =
    useState<ReviewSort>(
      'newest',
    );

  const [page, setPage] =
    useState(1);

  /* =======================================
     REVIEW DATA STATES
     ======================================= */

  const [reviews, setReviews] =
    useState<ReviewListResponse | null>(
      null,
    );

  const [loading, setLoading] =
    useState(true);

  const [error, setError] =
    usePopupMessage('error');

  const [, setNotice] =
    usePopupMessage('success');

  const [
    ,
    setActionError,
  ] = usePopupMessage('error');

  const [reload, setReload] =
    useState(0);

  /* =======================================
     POPUP STATES
     ======================================= */

  const [
    selectedReview,
    setSelectedReview,
  ] = useState<AdminReview | null>(
    null,
  );

  const [busyId, setBusyId] =
    useState<string | null>(
      null,
    );

  const modalRef =
    useRef<HTMLDivElement>(null);

  const closeButtonRef =
    useRef<HTMLButtonElement>(null);

  const previousFocusRef =
    useRef<HTMLElement | null>(
      null,
    );

  /* =======================================
     LOAD HOTELS
     ======================================= */

  useEffect(() => {
    const controller =
      new AbortController();

    async function loadHotels() {
      setHotelLoading(true);

      setHotelError('');

      try {
        const result =
          await getAdminHotels(
            {
              page: hotelPage,

              limit: HOTEL_PAGE_SIZE,

              search:
                hotelSearch || undefined,
            },
            controller.signal,
          );

        if (controller.signal.aborted) {
          return;
        }

        setHotels(result);
      } catch (caught: unknown) {
        if (controller.signal.aborted) {
          return;
        }

        setHotels(null);

        setHotelError(
          getAdminApiError(caught),
        );
      } finally {
        if (!controller.signal.aborted) {
          setHotelLoading(false);
        }
      }
    }

    void loadHotels();

    return () => {
      controller.abort();
    };
  }, [
    hotelPage,
    hotelSearch,
  ]);

  /* =======================================
     LOAD REVIEWS
     ======================================= */

  useEffect(() => {
    const controller =
      new AbortController();

    async function loadReviews() {
      setLoading(true);

      setError('');

      try {
        const result =
          await getAdminReviews(
            {
              page,

              limit: REVIEW_PAGE_SIZE,

              hotelId:
                selectedHotelId ||
                undefined,

              search:
                search || undefined,

              rating:
                rating === ''
                  ? undefined
                  : Number(rating),

              status:
                status || undefined,

              sort,
            },
            controller.signal,
          );

        if (controller.signal.aborted) {
          return;
        }

        setReviews(result);

        /*
         * Nếu trang hiện tại vượt quá
         * tổng số trang sau khi xóa/ẩn
         * đánh giá thì quay lại trang
         * hợp lệ.
         */
        if (
          page > 1 &&
          page > result.meta.totalPages
        ) {
          setPage(
            Math.max(
              1,
              result.meta.totalPages,
            ),
          );
        }
      } catch (caught: unknown) {
        if (controller.signal.aborted) {
          return;
        }

        setReviews(null);

        setError(
          getAdminApiError(caught),
        );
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
  }, [
    page,
    selectedHotelId,
    search,
    rating,
    status,
    sort,
    reload,
  ]);

  /* =======================================
     POPUP KEYBOARD AND SCROLL
     ======================================= */

  useEffect(() => {
    if (!selectedReview) {
      return;
    }

    const previousOverflow =
      document.body.style.overflow;

    document.body.style.overflow =
      'hidden';

    const frame =
      window.requestAnimationFrame(
        () => {
          closeButtonRef.current?.focus();
        },
      );

    function handleKeyDown(
      event: KeyboardEvent,
    ) {
      if (event.key === 'Escape') {
        if (busyId === null) {
          setSelectedReview(null);

          window.requestAnimationFrame(
            () => {
              previousFocusRef.current
                ?.focus();
            },
          );
        }

        return;
      }

      if (event.key !== 'Tab') {
        return;
      }

      const focusable =
        modalRef.current
          ?.querySelectorAll<HTMLElement>(
            'button:not([disabled]), ' +
              'input:not([disabled]), ' +
              'select:not([disabled]), ' +
              'a[href]',
          );

      if (!focusable?.length) {
        return;
      }

      const first =
        focusable[0];

      const last =
        focusable[
          focusable.length - 1
        ];

      /*
       * Giữ Tab bên trong popup.
       */
      if (
        event.shiftKey &&
        document.activeElement === first
      ) {
        event.preventDefault();

        last.focus();
      } else if (
        !event.shiftKey &&
        document.activeElement === last
      ) {
        event.preventDefault();

        first.focus();
      } else if (
        !modalRef.current?.contains(
          document.activeElement,
        )
      ) {
        event.preventDefault();

        first.focus();
      }
    }

    document.addEventListener(
      'keydown',
      handleKeyDown,
    );

    return () => {
      document.body.style.overflow =
        previousOverflow;

      window.cancelAnimationFrame(
        frame,
      );

      document.removeEventListener(
        'keydown',
        handleKeyDown,
      );
    };
  }, [
    selectedReview?.id,
    busyId,
  ]);

  /* =======================================
     HOTEL HANDLERS
     ======================================= */

  function handleHotelSearch(
    event: FormEvent<HTMLFormElement>,
  ): void {
    event.preventDefault();

    setHotelPage(1);

    setHotelSearch(
      hotelSearchInput.trim(),
    );
  }

  function handleSelectHotel(
    hotelId: string,
  ): void {
    const hotel =
      hotels?.data.find(
        (item) => item.id === hotelId,
      );

    setSelectedHotelId(hotelId);

    setSelectedHotelName(
      hotel?.name ?? '',
    );

    setPage(1);
  }

  /* =======================================
     REVIEW FILTER HANDLERS
     ======================================= */

  function handleSearch(
    event: FormEvent<HTMLFormElement>,
  ): void {
    event.preventDefault();

    const nextSearch =
      searchInput.trim();

    setSearch(nextSearch);

    setPage(1);

    if (
      nextSearch === search &&
      page === 1
    ) {
      setReload(
        (current) => current + 1,
      );
    }
  }

  function handleStatusChange(
    value: string,
  ): void {
    if (isReviewStatus(value)) {
      setStatus(value);
    } else {
      setStatus('');
    }

    setPage(1);
  }

  function handleSortChange(
    value: string,
  ): void {
    if (!isReviewSort(value)) {
      return;
    }

    setSort(value);

    setPage(1);
  }

  function resetFilters(): void {
    setSearchInput('');

    setSearch('');

    setSelectedHotelId('');

    setSelectedHotelName('');

    setRating('');

    setStatus('');

    setSort('newest');

    setPage(1);

    setReload(
      (current) => current + 1,
    );
  }

  function refreshReviews(): void {
    setReload(
      (current) => current + 1,
    );
  }

  /* =======================================
     POPUP HANDLERS
     ======================================= */

  function openReview(
    review: AdminReview,
    trigger: HTMLElement,
  ): void {
    previousFocusRef.current =
      trigger;

    setActionError('');

    setSelectedReview(review);
  }

  function closeReview(): void {
    if (busyId !== null) {
      return;
    }

    setSelectedReview(null);

    setActionError('');

    window.requestAnimationFrame(
      () => {
        previousFocusRef.current
          ?.focus();
      },
    );
  }

  /* =======================================
     REVIEW MODERATION
     ======================================= */

  async function changeReviewStatus(
    review: AdminReview,
  ): Promise<void> {
    if (busyId !== null) {
      return;
    }

    if (
      review.status !== 'PUBLISHED' &&
      review.status !== 'HIDDEN'
    ) {
      return;
    }

    const shouldHide =
      review.status === 'PUBLISHED';

    const actionLabel =
      shouldHide
        ? 'ẩn'
        : 'công khai lại';

    const confirmed =
      (await confirmPopup(
        `Bạn có chắc muốn ${actionLabel} ` +
          `đánh giá của ${review.userName}?`,
      ));

    if (!confirmed) {
      return;
    }

    setBusyId(review.id);

    setActionError('');

    setNotice('');

    try {
      if (shouldHide) {
        await hideAdminReview(
          review.id,
        );
      } else {
        await publishAdminReview(
          review.id,
        );
      }

      const nextStatus:
        AdminReviewStatus =
        shouldHide
          ? 'HIDDEN'
          : 'PUBLISHED';

      /*
       * Cập nhật trạng thái bên
       * trong popup sau khi backend
       * xác nhận thao tác thành công.
       */
      setSelectedReview(
        (current) => {
          if (
            !current ||
            current.id !== review.id
          ) {
            return current;
          }

          return {
            ...current,
            status: nextStatus,
          };
        },
      );

      setNotice(
        shouldHide
          ? 'Đã ẩn đánh giá thành công.'
          : 'Đã công khai lại đánh giá.',
      );

      /*
       * Tải lại danh sách từ backend.
       * Nếu đang lọc theo trạng thái,
       * đánh giá sẽ tự chuyển khỏi
       * danh sách tương ứng.
       */
      refreshReviews();
    } catch (caught: unknown) {
      setActionError(
        getAdminApiError(caught),
      );
    } finally {
      setBusyId(null);
    }
  }

  /* =======================================
     DERIVED DATA
     ======================================= */

  const selectedHotelOnPage =
    hotels?.data.some(
      (hotel) =>
        hotel.id === selectedHotelId,
    ) ?? false;

  const totalPages =
    reviews?.meta.totalPages ?? 0;

  const isBusy =
    busyId !== null;

  /* =======================================
     RENDER
     ======================================= */

  return (
    <>
      <main className="admin-reviews-page">

        {/* PAGE HEADER */}

        <header className="admin-reviews-heading">
          <div>
            <p className="admin-reviews-eyebrow">
              VOYNESTA MANAGEMENT
            </p>

            <h1>
              Quản lý đánh giá
            </h1>

            <p>
              Tìm kiếm, kiểm duyệt và
              quản lý đánh giá của khách hàng.
            </p>
          </div>

          <button
            type="button"
            className="admin-reviews-button"
            disabled={loading}
            onClick={refreshReviews}
          >
            Làm mới
          </button>
        </header>

        {/* HOTEL FILTER */}

        <section className="admin-reviews-panel">
          <h2>
            Lọc theo khách sạn
          </h2>

          <form
            className="admin-reviews-hotel-search"
            onSubmit={handleHotelSearch}
          >
            <input
              type="search"
              value={hotelSearchInput}
              onChange={(event) => {
                setHotelSearchInput(
                  event.target.value,
                );
              }}
              placeholder="Tìm tên khách sạn..."
              aria-label="Tìm khách sạn"
            />

            <button
              type="submit"
              className="admin-reviews-button admin-reviews-button--primary"
            >
              Tìm khách sạn
            </button>
          </form>

          

          <label className="admin-reviews-field">
            <span>
              Khách sạn
            </span>

            <select
              value={selectedHotelId}
              disabled={hotelLoading}
              onChange={(event) => {
                handleSelectHotel(
                  event.target.value,
                );
              }}
            >
              <option value="">
                Tất cả khách sạn
              </option>

              {selectedHotelId &&
                !selectedHotelOnPage && (
                  <option
                    value={selectedHotelId}
                  >
                    {selectedHotelName}
                  </option>
                )}

              {hotels?.data.map(
                (hotel) => (
                  <option
                    key={hotel.id}
                    value={hotel.id}
                  >
                    {hotel.name}
                  </option>
                ),
              )}
            </select>
          </label>

          <div className="admin-reviews-pagination">
            <button
              type="button"
              className="admin-reviews-button"
              disabled={
                hotelLoading ||
                hotelPage <= 1
              }
              onClick={() => {
                setHotelPage(
                  (current) => current - 1,
                );
              }}
            >
              Trước
            </button>

            <span>
              Trang khách sạn{' '}
              {hotels?.meta.page ?? hotelPage}
              {' / '}
              {hotels?.meta.totalPages ?? '—'}
            </span>

            <button
              type="button"
              className="admin-reviews-button"
              disabled={
                hotelLoading ||
                !hotels ||
                hotelPage >=
                  hotels.meta.totalPages
              }
              onClick={() => {
                setHotelPage(
                  (current) => current + 1,
                );
              }}
            >
              Sau
            </button>
          </div>
        </section>

        {/* REVIEWS */}

        <section className="admin-reviews-panel">

          <div className="admin-reviews-section-heading">
            <div>
              <h2>
                Danh sách đánh giá
              </h2>

              <p>
                Xem và kiểm duyệt
                tất cả đánh giá trong hệ thống.
              </p>
            </div>
          </div>

          {/* FILTER FORM */}

          <form
            className="admin-reviews-filters"
            onSubmit={handleSearch}
          >
            {/* SEARCH */}

            <label>
              <span>
                Tìm kiếm
              </span>

              <input
                type="search"
                value={searchInput}
                maxLength={100}
                onChange={(event) => {
                  setSearchInput(
                    event.target.value,
                  );
                }}
                placeholder="Tên khách, khách sạn, nội dung..."
              />
            </label>

            {/* STATUS */}

            <label>
              <span>
                Trạng thái
              </span>

              <select
                value={status}
                onChange={(event) => {
                  handleStatusChange(
                    event.target.value,
                  );
                }}
              >
                <option value="">
                  Tất cả
                </option>

                <option value="PUBLISHED">
                  Công khai
                </option>

                <option value="HIDDEN">
                  Đã ẩn
                </option>
              </select>
            </label>

            {/* RATING */}

            <label>
              <span>
                Số sao
              </span>

              <select
                value={rating}
                onChange={(event) => {
                  setRating(
                    event.target.value,
                  );

                  setPage(1);
                }}
              >
                <option value="">
                  Tất cả
                </option>

                {[5, 4, 3, 2, 1].map(
                  (value) => (
                    <option
                      key={value}
                      value={String(value)}
                    >
                      {value} sao
                    </option>
                  ),
                )}
              </select>
            </label>

            {/* SORT */}

            <label>
              <span>
                Sắp xếp
              </span>

              <select
                value={sort}
                onChange={(event) => {
                  handleSortChange(
                    event.target.value,
                  );
                }}
              >
                {SORT_OPTIONS.map(
                  (item) => (
                    <option
                      key={item.value}
                      value={item.value}
                    >
                      {item.label}
                    </option>
                  ),
                )}
              </select>
            </label>

            {/* ACTIONS */}

            <div className="admin-reviews-filter-actions">
              <button
                type="submit"
                className="admin-reviews-button admin-reviews-button--primary"
              >
                Tìm kiếm
              </button>

              <button
                type="button"
                className="admin-reviews-button"
                onClick={resetFilters}
              >
                Xóa lọc
              </button>
            </div>
          </form>

          {/* SUMMARY */}

          <div className="admin-reviews-summary">
            <span>
              Tổng kết quả:
            </span>

            <strong>
              {loading
                ? '...'
                : reviews?.meta.total ?? '—'}
            </strong>
          </div>

          {/* SUCCESS */}

          

          {/* ACTION ERROR */}

          {/* FETCH ERROR */}

          

          {/* LOADING */}

          {loading && (
            <div
              className="admin-reviews-message"
              role="status"
            >
              Đang tải danh sách đánh giá...
            </div>
          )}

          {/* EMPTY */}

          {!loading &&
            !error &&
            reviews?.data.length === 0 && (
              <div className="admin-reviews-message">
                Không có đánh giá phù hợp.
              </div>
            )}

          {/* TABLE */}

          {!loading &&
            !error &&
            reviews &&
            reviews.data.length > 0 && (
              <div className="admin-reviews-table-wrap">

                <table className="admin-reviews-table">
                  <thead>
                    <tr>
                      <th>
                        Khách hàng
                      </th>

                      <th>
                        Khách sạn
                      </th>

                      <th>
                        Nội dung
                      </th>

                      <th>
                        Số sao
                      </th>

                      <th>
                        Trạng thái
                      </th>

                      <th>
                        Ngày tạo
                      </th>

                      <th>
                        Thao tác
                      </th>
                    </tr>
                  </thead>

                  <tbody>
                    {reviews.data.map(
                      (review) => (
                        <tr key={review.id}>

                          {/* CUSTOMER */}

                          <td>
                            <strong>
                              {review.userName}
                            </strong>
                          </td>

                          {/* HOTEL */}

                          <td>
                            {review.hotelName}
                          </td>

                          {/* REVIEW */}

                          <td>
                            <strong>
                              {review.title ||
                                'Đánh giá khách sạn'}
                            </strong>

                            <p className="admin-reviews-excerpt">
                              {review.content}
                            </p>
                          </td>

                          {/* RATING */}

                          <td>
                            <ReviewStars
                              rating={review.rating}
                            />
                          </td>

                          {/* STATUS */}

                          <td>
                            <span
                              className={
                                'admin-reviews-status ' +
                                `admin-reviews-status--${review.status.toLowerCase()}`
                              }
                            >
                              {getReviewStatusLabel(
                                review.status,
                              )}
                            </span>
                          </td>

                          {/* CREATED AT */}

                          <td>
                            {formatReviewDate(
                              review.createdAt,
                            )}
                          </td>

                          {/* ACTIONS */}

                          <td>
                            <div className="admin-reviews-actions">
                              <button
                                type="button"
                                className="admin-reviews-button"
                                onClick={(event) => {
                                  openReview(
                                    review,
                                    event.currentTarget,
                                  );
                                }}
                              >
                                Chi tiết
                              </button>

                              {(
                                review.status ===
                                  'PUBLISHED' ||
                                review.status ===
                                  'HIDDEN'
                              ) && (
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  className={
                                    review.status ===
                                    'PUBLISHED'
                                      ? 'admin-reviews-button admin-reviews-button--danger'
                                      : 'admin-reviews-button admin-reviews-button--success'
                                  }
                                  onClick={() => {
                                    void changeReviewStatus(
                                      review,
                                    );
                                  }}
                                >
                                  {busyId === review.id
                                    ? 'Đang xử lý...'
                                    : review.status ===
                                        'PUBLISHED'
                                      ? 'Ẩn'
                                      : 'Công khai'}
                                </button>
                              )}
                            </div>
                          </td>

                        </tr>
                      ),
                    )}
                  </tbody>
                </table>
              </div>
            )}

          {/* REVIEW PAGINATION */}

          {!loading &&
            !error &&
            totalPages > 1 && (
              <nav
                className="admin-reviews-pagination"
                aria-label="Phân trang đánh giá"
              >
                <button
                  type="button"
                  className="admin-reviews-button"
                  disabled={
                    page <= 1 ||
                    isBusy
                  }
                  onClick={() => {
                    setPage(
                      (current) => current - 1,
                    );
                  }}
                >
                  Trang trước
                </button>

                <span>
                  Trang{' '}
                  {reviews?.meta.page ?? page}
                  {' / '}
                  {totalPages}
                </span>

                <button
                  type="button"
                  className="admin-reviews-button"
                  disabled={
                    page >= totalPages ||
                    isBusy
                  }
                  onClick={() => {
                    setPage(
                      (current) => current + 1,
                    );
                  }}
                >
                  Trang sau
                </button>
              </nav>
            )}

        </section>
      </main>

      {/* =====================================
          REVIEW POPUP
          ===================================== */}

      {selectedReview &&
        createPortal(
          <div
            className="admin-reviews-modal-backdrop"
            onMouseDown={(event) => {
              if (
                event.target ===
                event.currentTarget
              ) {
                closeReview();
              }
            }}
          >
            <div
              ref={modalRef}
              className="admin-reviews-modal"
              role="dialog"
              aria-modal="true"
              aria-labelledby="admin-review-modal-title"
              tabIndex={-1}
            >

              {/* POPUP HEADER */}

              <div className="admin-reviews-modal-heading">
                <div>
                  <p>
                    CHI TIẾT ĐÁNH GIÁ
                  </p>

                  <h2 id="admin-review-modal-title">
                    {selectedReview.title ||
                      'Đánh giá khách sạn'}
                  </h2>
                </div>

                <button
                  ref={closeButtonRef}
                  type="button"
                  className="admin-reviews-modal-close"
                  aria-label="Đóng popup"
                  disabled={isBusy}
                  onClick={closeReview}
                >
                  ×
                </button>
              </div>

              {/* POPUP BODY */}

              <div className="admin-reviews-modal-body">

                <div className="admin-reviews-detail-grid">

                  <div>
                    <span>
                      Khách hàng
                    </span>

                    <strong>
                      {selectedReview.userName}
                    </strong>
                  </div>

                  <div>
                    <span>
                      Khách sạn
                    </span>

                    <strong>
                      {selectedReview.hotelName}
                    </strong>
                  </div>

                  <div>
                    <span>
                      Hạng phòng
                    </span>

                    <strong>
                      {selectedReview.roomTypeName ??
                        'Không xác định'}
                    </strong>
                  </div>

                  <div>
                    <span>
                      Số sao
                    </span>

                    <ReviewStars
                      rating={selectedReview.rating}
                    />
                  </div>

                  <div>
                    <span>
                      Trạng thái
                    </span>

                    <strong>
                      {getReviewStatusLabel(
                        selectedReview.status,
                      )}
                    </strong>
                  </div>

                  <div>
                    <span>
                      Ngày tạo
                    </span>

                    <strong>
                      {formatReviewDate(
                        selectedReview.createdAt,
                      )}
                    </strong>
                  </div>

                  <div>
                    <span>
                      Ngày cập nhật
                    </span>

                    <strong>
                      {formatReviewDate(
                        selectedReview.updatedAt,
                      )}
                    </strong>
                  </div>

                  <div>
                    <span>
                      ID đánh giá
                    </span>

                    <strong className="admin-reviews-id">
                      {selectedReview.id}
                    </strong>
                  </div>

                </div>

                {/* REVIEW CONTENT */}

                <section className="admin-reviews-modal-content">
                  <h3>
                    Nội dung đánh giá
                  </h3>

                  <p>
                    {selectedReview.content ||
                      'Không có nội dung.'}
                  </p>
                </section>

                {/* ACTION ERROR */}

                

              </div>

              {/* POPUP FOOTER */}

              <div className="admin-reviews-modal-footer">

                {(
                  selectedReview.status ===
                    'PUBLISHED' ||
                  selectedReview.status ===
                    'HIDDEN'
                ) && (
                  <button
                    type="button"
                    disabled={isBusy}
                    className={
                      selectedReview.status ===
                      'PUBLISHED'
                        ? 'admin-reviews-button admin-reviews-button--danger'
                        : 'admin-reviews-button admin-reviews-button--success'
                    }
                    onClick={() => {
                      void changeReviewStatus(
                        selectedReview,
                      );
                    }}
                  >
                    {isBusy
                      ? 'Đang xử lý...'
                      : selectedReview.status ===
                          'PUBLISHED'
                        ? 'Ẩn đánh giá'
                        : 'Công khai lại'}
                  </button>
                )}

                <button
                  type="button"
                  className="admin-reviews-button"
                  disabled={isBusy}
                  onClick={closeReview}
                >
                  Đóng
                </button>

              </div>
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}