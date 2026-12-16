
import { confirmPopup, usePopupMessage } from '../components/RealtimeToast';

import {
  useEffect,
  useState,
} from 'react';

import {
  Link,
  useNavigate,
} from 'react-router-dom';

import {
  getMyFavorites,
  removeFavorite,
} from '../services/favorite.service';

import type {
  FavoriteListResponse,
} from '../services/favorite.service';

import {
  useAuthStore,
} from '../stores/auth.store';

import './MyFavoritesPage.css';
import '../styles/hotel-cards.css';

const PAGE_SIZE = 12;

function formatCurrency(
  amount: string | null,
): string {
  if (amount === null) {
    return 'Liên hệ';
  }

  const numericAmount =
    Number(amount);

  if (!Number.isFinite(numericAmount)) {
    return 'Liên hệ';
  }

  return new Intl.NumberFormat(
    'vi-VN',
    {
      style: 'currency',
      currency: 'VND',
      maximumFractionDigits: 0,
    },
  ).format(numericAmount);
}

function getErrorMessage(
  error: unknown,
): string {
  return error instanceof Error
    ? error.message
    : 'Không thể thực hiện yêu cầu.';
}

export default function MyFavoritesPage() {
  const navigate =
    useNavigate();

  const accessToken =
    useAuthStore(
      (state) =>
        state.accessToken,
    );

  const user =
    useAuthStore(
      (state) =>
        state.user,
    );

  const [
    result,
    setResult,
  ] = useState<
    FavoriteListResponse | null
  >(null);

  const [
    page,
    setPage,
  ] = useState(1);

  const [
    reloadKey,
    setReloadKey,
  ] = useState(0);

  const [
    loading,
    setLoading,
  ] = useState(true);

  const [
    removingId,
    setRemovingId,
  ] = useState<
    string | null
  >(null);

  const [
    error,
    setError,
  ] = usePopupMessage('error');

  useEffect(() => {
    if (
      !accessToken ||
      user?.role !== 'CUSTOMER'
    ) {
      setResult(null);
      setLoading(false);
      return;
    }

    let active = true;

    async function loadFavorites() {
      setLoading(true);
      setError('');

      try {
        const response =
          await getMyFavorites({
            accessToken:
              accessToken!,
            page,
            limit:
              PAGE_SIZE,
          });

        if (!active) {
          return;
        }

        setResult(
          response,
        );

        if (
          response.data.length === 0 &&
          page > 1 &&
          response.meta.totalPages <
            page
        ) {
          setPage(
            Math.max(
              1,
              response.meta.totalPages,
            ),
          );
        }
      } catch (
        caughtError: unknown
      ) {
        if (!active) {
          return;
        }

        setError(
          getErrorMessage(
            caughtError,
          ),
        );
      } finally {
        if (active) {
          setLoading(false);
        }
      }
    }

    void loadFavorites();

    return () => {
      active = false;
    };
  }, [
    accessToken,
    user?.role,
    page,
    reloadKey,
  ]);

  async function handleRemove(
    hotelId: string,
    hotelName: string,
  ): Promise<void> {
    if (
      !accessToken ||
      removingId
    ) {
      return;
    }

    const confirmed =
      (await confirmPopup(
        `Bỏ "${hotelName}" khỏi danh sách yêu thích?`,
      ));

    if (!confirmed) {
      return;
    }

    setRemovingId(
      hotelId,
    );

    setError('');

    try {
      await removeFavorite(
        hotelId,
        {
          accessToken,
        },
      );

      if (
        result?.data.length === 1 &&
        page > 1
      ) {
        setPage(
          (current) =>
            current - 1,
        );
      } else {
        setReloadKey(
          (current) =>
            current + 1,
        );
      }
    } catch (
      caughtError: unknown
    ) {
      setError(
        getErrorMessage(
          caughtError,
        ),
      );
    } finally {
      setRemovingId(
        null,
      );
    }
  }

  if (
    !accessToken ||
    user?.role !== 'CUSTOMER'
  ) {
    return (
      <main className="favorites-page voy-customer-page voy-favorites-page">
        <section className="favorites-state">
          <h1>
            Khách sạn yêu thích
          </h1>

          <p>
            Vui lòng đăng nhập bằng
            tài khoản khách hàng.
          </p>

          <Link to="/login">
            Đăng nhập
          </Link>
        </section>
      </main>
    );
  }

  const favorites =
    result?.data ??
    [];

  const meta =
    result?.meta ??
    null;

  return (
    <main className="favorites-page voy-customer-page voy-favorites-page">
      <div className="favorites-container">
        <div className="favorites-heading">
          <div>
            <Link
              className="favorites-back"
              to="/"
            >
              ← Trang chủ
            </Link>

            

            <h1>
              Khách sạn yêu thích
            </h1>

            <p className="favorites-description">
              Lưu lại những khách sạn
              bạn quan tâm để dễ dàng
              tìm kiếm và đặt phòng.
            </p>
          </div>

          <div className="favorites-count">
            <span>
              Đã lưu
            </span>

            <strong>
              {meta?.total ?? 0}
            </strong>
          </div>
        </div>

        <p className="voy-catalog-note">Ảnh, giá và phòng minh họa phục vụ đồ án; không nhận đặt phòng thật.</p>
        {loading && (
          <div
            className="favorites-loading"
            role="status"
          >
            Đang tải danh sách
            khách sạn yêu thích...
          </div>
        )}

        {!loading &&
          !error &&
          favorites.length === 0 && (
            <section className="favorites-empty">
              <span aria-hidden="true">
                ♡
              </span>

              <h2>
                Bạn chưa lưu khách sạn nào
              </h2>

              <p>
                Khi tìm được khách sạn
                ưng ý, hãy bấm nút trái
                tim để lưu vào đây.
              </p>

              <Link to="/">
                Khám phá khách sạn
              </Link>
            </section>
          )}

        {!loading &&
          favorites.length > 0 && (
            <div className="favorites-grid">
              {favorites.map(
                (hotel) => (
                  <article
                    className="favorites-card"
                    key={
                      hotel.hotelId
                    }
                  >
                    <div className="favorites-card__image">
                      {hotel.thumbnail ? (
                        <img
                          src={
                            hotel.thumbnail
                              .url
                          }
                          alt={
                            hotel.thumbnail
                              .altText ??
                            hotel.name
                          }
                          loading="lazy"
                        />
                      ) : (
                        <div className="favorites-card__placeholder">
                          SH
                        </div>
                      )}

                      <button
                        type="button"
                        className="favorites-card__remove"
                        aria-label={
                          `Bỏ yêu thích ${hotel.name}`
                        }
                        title={
                          'Bỏ yêu thích'
                        }
                        disabled={
                          removingId !==
                          null
                        }
                        onClick={() => {
                          void handleRemove(
                            hotel.hotelId,
                            hotel.name,
                          );
                        }}
                      >
                        {removingId ===
                        hotel.hotelId
                          ? '…'
                          : '♥'}
                      </button>

                      {hotel.starRating !== null && hotel.starRating > 0 && (
                        <span className="favorites-card__stars">
                          ★{' '}
                          {hotel.starRating}
                        </span>
                      )}
                    </div>

                    <div className="favorites-card__body">
                      <p className="favorites-card__location">
                        {[
                          hotel.districtName,
                          hotel.provinceName,
                        ]
                          .filter(
                            Boolean,
                          )
                          .join(', ') ||
                          'Việt Nam'}
                      </p>

                      <h2 title={hotel.name}>
                        <Link to={`/hotels/${hotel.slug}`}>{hotel.name}</Link>
                      </h2>

                      {hotel.addressLine && (
                        <p className="favorites-card__address">
                          {
                            hotel.addressLine
                          }
                        </p>
                      )}

                      {hotel.averageRating !== null && (hotel.reviewCount ?? 0) > 0 && (
                        <div className="favorites-card__rating">
                          <strong>
                            {hotel.averageRating
                              .toFixed(1)}
                          </strong>

                          <span>
                            {hotel.reviewCount ??
                              0}{' '}
                            đánh giá
                          </span>
                        </div>
                      )}

                      <div className="favorites-card__footer">
                        <div>
                          <span>
                            Giá từ
                          </span>

                          <strong>
                            {formatCurrency(
                              hotel.startingPrice,
                            )}
                          </strong>

                          <small>
                            / đêm
                          </small>
                        </div>

                        <button
                          type="button"
                          onClick={() =>
                            navigate(
                              `/hotels/${hotel.slug}`,
                            )
                          }
                        >
                          Xem phòng
                        </button>
                      </div>
                    </div>
                  </article>
                ),
              )}
            </div>
          )}

        {meta &&
          meta.totalPages > 1 && (
            <nav
              className="favorites-pagination"
              aria-label={
                'Phân trang khách sạn yêu thích'
              }
            >
              <button
                type="button"
                disabled={
                  loading ||
                  page <= 1
                }
                onClick={() =>
                  setPage(
                    (current) =>
                      Math.max(
                        1,
                        current - 1,
                      ),
                  )
                }
              >
                Trang trước
              </button>

              <span>
                Trang {meta.page}/
                {meta.totalPages}
              </span>

              <button
                type="button"
                disabled={
                  loading ||
                  page >=
                    meta.totalPages
                }
                onClick={() =>
                  setPage(
                    (current) =>
                      current + 1,
                  )
                }
              >
                Trang sau
              </button>
            </nav>
          )}
      </div>
    </main>
  );
}
