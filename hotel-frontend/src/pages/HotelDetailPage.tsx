import { CompareHotelButton } from '../components/HotelCompare';
import { CancellationPolicyNotice } from '../components/CancellationPolicyPanel';
import HotelOffers from '../components/HotelOffers';
import { PopupDialog, usePopupFeedback, usePopupMessage } from '../components/RealtimeToast';
import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';

import AvailabilitySearch from '../components/AvailabilitySearch';
import FavoriteButton from '../components/FavoriteButton';
import HotelReviews from '../components/HotelReviews';
import HotelLocation from '../components/HotelLocation';

import {
  getHotelDetail,
  getPublicHotelProducts,
  type PublicHotelProductList,
} from '../services/hotel.service';

import type { HotelDetail, HotelImage, RoomType } from '../types/hotel.types';

import { trackHotelView } from '../services/recommendation-tracking.service';
import './HotelDetailPage.css';

function formatCurrency(value: string): string {
  return new Intl.NumberFormat('vi-VN', {
    style: 'currency',
    currency: 'VND',
    maximumFractionDigits: 0,
  }).format(Number(value));
}

function formatTime(value: string): string {
  return new Date(value).toLocaleTimeString('vi-VN', {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'UTC',
  });
}

function getBedTypeLabel(bedType: string): string {
  const labels: Record<string, string> = {
    SINGLE: 'Giường đơn',
    DOUBLE: 'Giường đôi',
    QUEEN: 'Giường Queen',
    KING: 'Giường King',
    TWIN: 'Hai giường đơn',
    BUNK: 'Giường tầng',
    SOFA_BED: 'Sofa giường',
  };

  return labels[bedType] ?? bedType;
}

function scrollToAvailability(): void {
  document.getElementById('availability-search')?.scrollIntoView({
    behavior: 'smooth',
    block: 'start',
  });
  document.querySelector<HTMLFormElement>('#availability-search form')?.requestSubmit();
}

function RoomTypeCard({ roomType }: { roomType: RoomType }) {
  const thumbnail = roomType.images[0] ?? null;

  return (
    <article className="room-type-card">
      <div className="room-type-image">
        {thumbnail ? (
          <img
            src={thumbnail.url}
            alt={thumbnail.altText ?? roomType.name}
            loading="lazy"
          />
        ) : (
          <div className="room-image-placeholder">PHÒNG</div>
        )}
      </div>

      <div className="room-type-content">
        <div className="room-type-title">
          <div>
            <h3>{roomType.name}</h3>
            <p>{roomType.description ?? 'Thông tin hạng phòng đang được cập nhật.'}</p>
          </div>

          <div className="room-price">
            <span>Giá mỗi đêm</span>
            <strong>{formatCurrency(roomType.basePrice)}</strong>
          </div>
        </div>

        <div className="room-specifications">
          <span>👤 {roomType.maxAdults} người lớn</span>
          <span>👶 {roomType.maxChildren} trẻ em</span>
          <span>
            🛏️ {roomType.bedCount} {getBedTypeLabel(roomType.bedType)}
          </span>
          {roomType.areaSqm && <span>📐 {roomType.areaSqm} m²</span>}
          <span>🚪 {roomType.roomCount} phòng</span>
        </div>

        {roomType.amenities.length > 0 && (
          <div className="room-amenities">
            {roomType.amenities.slice(0, 6).map((amenity) => (
              <span key={amenity.id}>{amenity.name}</span>
            ))}
          </div>
        )}

        <button
          type="button"
          className="check-room-button"
          onClick={scrollToAvailability}
        >
          Kiểm tra phòng trống
        </button>
      </div>
    </article>
  );
}

function HotelProducts({ hotelId }: { hotelId: string }) {
  const [catalog, setCatalog] = useState<PublicHotelProductList | null>(null);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = usePopupMessage('error');
  const [reload, setReload] = useState(0);

  useEffect(() => {
    const controller = new AbortController();

    async function loadProducts(): Promise<void> {
      setLoading(true);
      setError('');
      setCatalog(null);

      try {
        const result = await getPublicHotelProducts(hotelId, page, controller.signal);

        if (controller.signal.aborted) return;

        // Sản phẩm có thể bị ngừng bán khi khách đang xem.
        if (result && page > Math.max(1, result.meta.totalPages)) {
          setPage(Math.max(1, result.meta.totalPages));
          return;
        }

        setCatalog(result);
      } catch {
        if (!controller.signal.aborted) {
          setError('Chưa tải được sản phẩm. Vui lòng thử lại.');
        }
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }

    void loadProducts();
    return () => controller.abort();
  }, [hotelId, page, reload]);

  if (!loading && !error && !catalog) return null;

  return (
    <section
      className="hotel-products-section"
      aria-labelledby="hotel-products-title"
      aria-busy={loading}
    >
      <div className="hotel-products-heading">
        <div>
          <p>SẢN PHẨM TẠI KHÁCH SẠN</p>
          <h2 id="hotel-products-title">Sản phẩm và giá</h2>
        </div>
        {catalog && <span>{catalog.meta.total} sản phẩm</span>}
      </div>

      {loading ? (
        <p className="hotel-products-state" role="status">
          Đang tải danh sách sản phẩm...
        </p>
      ) : error ? (
        <div className="hotel-products-error">
          <p>Chưa tải được danh mục sản phẩm.</p>
          <button type="button" onClick={() => setReload((value) => value + 1)}>
            Thử lại
          </button>
        </div>
      ) : catalog && catalog.data.length === 0 ? (
        <p className="hotel-products-state">
          Khách sạn đang cập nhật danh sách sản phẩm.
        </p>
      ) : catalog ? (
        <>
          <div className="hotel-products-grid">
            {catalog.data.map((product) => (
              <article key={product.id} className="hotel-product-card">
                <div className="hotel-product-card-top">
                  <span className="hotel-product-symbol" aria-hidden>
                    ◈
                  </span>
                  <span
                    className={
                      product.stock > 0
                        ? 'hotel-product-stock'
                        : 'hotel-product-stock hotel-product-stock--empty'
                    }
                  >
                    {product.stock > 0 ? 'Còn hàng' : 'Tạm hết hàng'}
                  </span>
                </div>

                <h3>{product.name}</h3>
                <div className="hotel-product-price">
                  <strong>{formatCurrency(product.price)}</strong>
                  <span>/ {product.unit}</span>
                </div>
              </article>
            ))}
          </div>

          {catalog.meta.totalPages > 1 && (
            <nav className="hotel-products-pagination" aria-label="Phân trang sản phẩm">
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => setPage((value) => value - 1)}
              >
                ← Trước
              </button>
              <span>
                Trang {page} / {catalog.meta.totalPages}
              </span>
              <button
                type="button"
                disabled={page >= catalog.meta.totalPages}
                onClick={() => setPage((value) => value + 1)}
              >
                Sau →
              </button>
            </nav>
          )}

          <p className="hotel-products-note">Vui lòng liên hệ lễ tân để mua sản phẩm.</p>
        </>
      ) : null}
    </section>
  );
}

export function HotelDetailPage() {
  const navigate = useNavigate();
  const { slug } = useParams<{ slug: string }>();

  const [hotel, setHotel] = useState<HotelDetail | null>(null);
  const [selectedImage, setSelectedImage] = useState<HotelImage | null>(null);
  const [galleryOpen, setGalleryOpen] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  usePopupFeedback(error ?? '');

  useEffect(() => {
    const controller = new AbortController();

    async function loadHotel(): Promise<void> {
      setIsLoading(true);
      setError(null);
      setHotel(null);
      setSelectedImage(null);

      if (!slug) {
        setError('Đường dẫn khách sạn không hợp lệ.');
        setIsLoading(false);
        return;
      }

      try {
        const result = await getHotelDetail(slug, controller.signal);

        if (controller.signal.aborted) return;
        setHotel(result);
        setSelectedImage(result.images[0] ?? null);
        void trackHotelView(result.id);
      } catch {
        if (!controller.signal.aborted) {
          setError('Không thể tải khách sạn. Vui lòng thử lại sau.');
        }
      } finally {
        if (!controller.signal.aborted) setIsLoading(false);
      }
    }

    void loadHotel();
    return () => controller.abort();
  }, [slug]);

  async function refreshHotelRating(): Promise<void> {
    if (!slug) return;

    const updatedHotel = await getHotelDetail(slug);
    setHotel((current) => {
      if (!current || current.id !== updatedHotel.id) {
        return current;
      }

      return {
        ...current,
        averageRating: updatedHotel.averageRating,
        reviewCount: updatedHotel.reviewCount,
      };
    });
  }

  if (isLoading) {
    return (
      <main className="hotel-detail-state" role="status">
        <h1>Đang tải khách sạn</h1>
        <p>Vui lòng chờ trong giây lát...</p>
      </main>
    );
  }

  if (error || !hotel) {
    return (
      <main className="hotel-detail-state">
        <h1>Không thể tải khách sạn</h1>
        <p>{error ?? 'Không tìm thấy dữ liệu khách sạn.'}</p>
        <button type="button" onClick={() => navigate('/', { replace: true })}>
          Quay về trang chủ
        </button>
      </main>
    );
  }

  return (
    <div className="hotel-detail-page">
      <main className="hotel-detail-main">
        <nav className="hotel-detail-breadcrumb" aria-label="Đường dẫn">
          <Link to="/">Trang chủ</Link><span>›</span>
          <Link to={`/explore?provinceCode=${hotel.province.code}`}>{hotel.province.name}</Link>
          <span>›</span><b>{hotel.name}</b>
        </nav>
        <section className="hotel-heading">
          <div>
            <div className="hotel-stars" aria-label={`${hotel.starRating} sao`}>
              {Array.from({ length: hotel.starRating }).map((_, index) => (
                <span key={index}>★</span>
              ))}
            </div>
            <h1>{hotel.name}</h1>
            <CompareHotelButton hotel={hotel} />
            <p>
              {hotel.addressLine}
              {hotel.district?.name ? `, ${hotel.district.name}` : ''},{' '}
              {hotel.province.name}
            </p>
            <FavoriteButton key={hotel.id} hotelId={hotel.id} />
          </div>

          <div className="detail-rating">
            <strong>{Number(hotel.averageRating).toFixed(1)}</strong>
            <span>{hotel.reviewCount} đánh giá</span>
          </div>
        </section>

        <section className="hotel-gallery" aria-label="Ảnh khách sạn">
          <div className="main-hotel-image">
            {selectedImage ? (
              <img src={selectedImage.url} alt={selectedImage.altText ?? hotel.name} />
            ) : (
              <div className="hotel-image-placeholder">
                <span>VOYNESTA</span>
              </div>
            )}
          </div>

          {hotel.images.length > 1 && (
            <div className="thumbnail-list">
              {hotel.images.filter((image) => image.id !== selectedImage?.id).slice(0, 4).map((image, index) => (
                <button
                  type="button"
                  key={image.id}
                  className={
                    selectedImage?.id === image.id ? 'thumbnail active' : 'thumbnail'
                  }
                  onClick={() => index === 3 && hotel.images.length > 4
                    ? setGalleryOpen(true) : setSelectedImage(image)}
                  aria-label={image.altText ?? 'Chọn ảnh khách sạn'}
                  aria-pressed={selectedImage?.id === image.id}
                >
                  <img src={image.url} alt={image.altText ?? hotel.name} loading="lazy" />
                  {index === 3 && hotel.images.length > 4 &&
                    <span className="hotel-gallery-more">Xem {hotel.images.length} ảnh ↗</span>}
                </button>
              ))}
            </div>
          )}
        </section>

        <nav className="hotel-section-tabs" aria-label="Nội dung khách sạn">
          <a href="#hotel-overview">Tổng quan</a>
          <a href="#availability-search">Chọn hạng phòng</a>
          <a href="#hotel-amenities">Tiện nghi</a>
          <a href="#hotel-location">Vị trí & lân cận</a>
          <a href="#hotel-reviews">Đánh giá</a>
          <a href="#hotel-policy">Chính sách lưu trú</a>
        </nav>
        <section id="hotel-overview" className="hotel-description-card">
          <h2>Khám phá {hotel.name}</h2>
          <p>{hotel.description ?? 'Thông tin khách sạn đang được cập nhật.'}</p>
        </section>
        <div className="hotel-stay-layout">
          <div className="hotel-stay-main">
            <AvailabilitySearch key={hotel.id} hotelId={hotel.id} />
            <details className="hotel-room-catalog" open>
              <summary>Các hạng phòng tại khách sạn
                <span>{hotel.roomTypes.length} hạng phòng</span></summary>
              <p>Giá cơ bản tham khảo. Kiểm tra ngày lưu trú để xem giá chính xác và chọn phòng.</p>
              <div className="room-type-list">
                {hotel.roomTypes.map((roomType) =>
                  <RoomTypeCard key={roomType.id} roomType={roomType} />)}
              </div>
              {!hotel.roomTypes.length && <p>Chưa có hạng phòng đang hoạt động.</p>}
            </details>
            <HotelOffers key={`offers-${hotel.id}`} hotelId={hotel.id} />
            <HotelProducts key={hotel.id} hotelId={hotel.id} />
          </div>
          <aside className="hotel-detail-sidebar">
            <section className="hotel-smart-card">
              <span>ĐẶT PHÒNG CÙNG VOYNESTA</span>
              <h2>Trải nghiệm kỳ nghỉ theo cách của bạn</h2>
              <p>Lựa chọn linh hoạt trong cùng một hành trình.</p>
              <ul><li>Chọn nhiều phòng, nhiều hạng trong một đơn</li>
                <li>Đại diện lưu trú riêng cho từng phòng</li>
                <li>Theo dõi trạng thái và mã nhận phòng</li>
                <li>Gửi yêu cầu dịch vụ đến khách sạn</li></ul>
            </section>
            <section id="hotel-amenities" className="hotel-sidebar-card">
              <h2>Tiện nghi khách sạn</h2>
              <div className="hotel-sidebar-amenities">
                {hotel.amenities.slice(0, 8).map((amenity) =>
                  <span key={amenity.id}>✓ {amenity.name}</span>)}
              </div>
              {!hotel.amenities.length && <p>Tiện nghi đang được cập nhật.</p>}
              {hotel.amenities.length > 8 && <details>
                <summary>Xem toàn bộ {hotel.amenities.length} tiện nghi</summary>
                <div className="hotel-sidebar-amenities">
                  {hotel.amenities.slice(8).map((amenity) =>
                    <span key={amenity.id}>✓ {amenity.name}</span>)}
                </div>
              </details>}
            </section>
            <section id="hotel-policy" className="hotel-sidebar-card">
              <h2>Chính sách lưu trú</h2>
              <div className="hotel-policy-times">
                <div><span>Nhận phòng</span><b>{formatTime(hotel.checkInTime)}</b></div>
                <div><span>Trả phòng</span><b>{formatTime(hotel.checkOutTime)}</b></div>
              </div>
              <CancellationPolicyNotice hotelId={hotel.id} />
              {hotel.phone && <p>Điện thoại: <strong>{hotel.phone}</strong></p>}
              {hotel.email && <p>Email: <strong>{hotel.email}</strong></p>}
            </section>
          </aside>
        </div>
        <div id="hotel-location">
        <HotelLocation key={'location-' + hotel.id} hotelId={hotel.id} />

        </div>
        <div id="hotel-reviews"><HotelReviews
          key={hotel.id}
          hotelId={hotel.id}
          onReviewCreated={refreshHotelRating}
        /></div>
        {galleryOpen && <PopupDialog title={`Ảnh ${hotel.name}`}
          onClose={() => setGalleryOpen(false)}>
          <div className="hotel-full-gallery">
            {hotel.images.map((image) => <button type="button" key={image.id}
              onClick={() => { setSelectedImage(image); setGalleryOpen(false); }}>
              <img src={image.url} alt={image.altText ?? hotel.name} loading="lazy" />
            </button>)}
          </div>
        </PopupDialog>}
      </main>
    </div>
  );
}