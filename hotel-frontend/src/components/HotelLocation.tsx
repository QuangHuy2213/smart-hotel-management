import { useEffect, useMemo, useState } from "react";
import GoogleMapPanel, { GoogleAttribution } from "./GoogleMapPanel";
import { notifyPopup, PopupDialog } from "./RealtimeToast";
import { getAdminApiError } from "../admin/services/admin.service";
import {
  getHotelPosition,
  getNearbyPlaces,
  getWalkingRoute,
  meters,
  NEARBY_CATEGORIES,
  type HotelPosition,
  type MapPoint,
  type NearbyPlace,
} from "../services/discovery.service";

export default function HotelLocation({ hotelId }: { hotelId: string }) {
  const [position, setPosition] = useState<HotelPosition | null>(null);
  const [category, setCategory] = useState("CONVENIENCE");
  const [radius, setRadius] = useState(1500);
  const [active, setActive] = useState(false);
  const [places, setPlaces] = useState<NearbyPlace[]>([]);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const [reload, setReload] = useState(0);
  const [selected, setSelected] = useState("");
  const [route, setRoute] = useState<{ name: string; lat: number; lng: number } | null>(
    null,
  );

  useEffect(() => {
    const controller = new AbortController();
    void getHotelPosition(hotelId, controller.signal)
      .then((value) => {
        if (!controller.signal.aborted) setPosition(value);
      })
      .catch(() => {
        /* Khách sạn vẫn hiển thị thông tin khi đang cập nhật tọa độ. */
      });
    return () => controller.abort();
  }, [hotelId]);

  useEffect(() => {
    if (!active || !position) return;
    const controller = new AbortController();
    setLoading(true);
    setFailed(false);
    setPlaces([]);
    void getNearbyPlaces(hotelId, category, radius, controller.signal)
      .then((value) => {
        if (!controller.signal.aborted) setPlaces(value.data);
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) {
          setFailed(true);
          notifyPopup(getAdminApiError(error), { kind: "error" });
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [active, position, hotelId, category, radius, reload]);

  const points = useMemo<MapPoint[]>(
    () =>
      position
        ? [
            {
              id: hotelId,
              lat: position.hotel.lat,
              lng: position.hotel.lng,
              label: "Khách sạn",
              title: position.hotel.name,
              kind: "hotel",
            },
            ...(position.center
              ? [
                  {
                    id: "center",
                    lat: position.center.lat,
                    lng: position.center.lng,
                    title: position.center.name,
                    label: "Trung tâm",
                    kind: "center" as const,
                  },
                ]
              : []),
            ...places.map((place, index) => ({
              id: place.id,
              lat: place.lat,
              lng: place.lng,
              label: String(index + 1),
              title: place.name,
              kind: "place" as const,
            })),
          ]
        : [],
    [position, places, hotelId],
  );

  return (
    <section className="hd-location">
      <header>
        <div>
          <span className="hd-eyebrow">VỊ TRÍ & KHU VỰC XUNG QUANH</span>
          <h2>Ở đây, bạn gần những đâu?</h2>
        </div>
        {position && (
          <a
            className="hd-button hd-button-light"
            target="_blank"
            rel="noreferrer"
            href={`https://www.google.com/maps/dir/?api=1&destination=${position.hotel.lat},${position.hotel.lng}`}
          >
            Chỉ đường đến khách sạn ↗
          </a>
        )}
      </header>
      {!position ? (
        <p className="hd-empty">Khách sạn đang cập nhật vị trí bản đồ.</p>
      ) : (
        <>
          {position.center && (
            <div className="hd-center-note">
              <span>⌖</span>
              <div>
                <b>
                  {meters(position.center.distanceMeters)} đến {position.center.name}
                </b>
                <small>
                  Khoảng cách đường thẳng đến mốc trung tâm được cấu hình cho khu vực.
                </small>
              </div>
              <button type="button" onClick={() => setRoute(position.center)}>
                Xem đường đi
              </button>
            </div>
          )}
          <div className="hd-location-layout">
            <GoogleMapPanel
              points={points}
              selectedId={selected}
              onSelect={(id) => {
                setSelected(id);
                document
                  .getElementById("nearby-" + id)
                  ?.scrollIntoView({ block: "nearest", behavior: "smooth" });
              }}
            />
            <div className="hd-nearby-panel">
              <h3>Khám phá xung quanh</h3>
              <div className="hd-nearby-categories">
                {Object.entries(NEARBY_CATEGORIES).map(([value, label]) => (
                  <button
                    type="button"
                    key={value}
                    className={value === category ? "selected" : ""}
                    onClick={() => {
                      setCategory(value);
                      setActive(true);
                    }}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <label className="hd-radius">
                Trong bán kính
                <select
                  value={radius}
                  onChange={(event) => setRadius(Number(event.target.value))}
                >
                  {[500, 1500, 3000, 5000, 10000].map((value) => (
                    <option key={value} value={value}>
                      {meters(value)}
                    </option>
                  ))}
                </select>
              </label>
              {!active ? (
                <div className="hd-empty">
                  <p>Tìm địa điểm mua sắm, ăn uống và vui chơi quanh khách sạn.</p>
                  <button
                    type="button"
                    className="hd-button"
                    onClick={() => setActive(true)}
                  >
                    Khám phá địa điểm
                  </button>
                </div>
              ) : loading ? (
                <p className="hd-empty" role="status">
                  Đang tìm địa điểm...
                </p>
              ) : failed ? (
                <div className="hd-empty">
                  <p>Chưa tải được địa điểm.</p>
                  <button
                    type="button"
                    className="hd-button"
                    onClick={() => setReload((n) => n + 1)}
                  >
                    Thử lại
                  </button>
                </div>
              ) : !places.length ? (
                <p className="hd-empty">Chưa tìm được địa điểm trong bán kính đã chọn.</p>
              ) : (
                <div className="hd-nearby-list">
                  {places.map((place, index) => (
                    <article
                      id={"nearby-" + place.id}
                      key={place.id}
                      className={selected === place.id ? "selected" : ""}
                      onMouseEnter={() => setSelected(place.id)}
                    >
                      <span className="hd-place-number">{index + 1}</span>
                      <div>
                        <h4>{place.name}</h4>
                        <p>{place.address}</p>
                        <small>{meters(place.distanceMeters)} đường thẳng</small>
                        {place.rating !== null && (
                          <small>
                            ★ {place.rating} · {place.ratingCount ?? 0} đánh giá Google
                            Maps
                          </small>
                        )}
                        {place.openNow !== null && (
                          <small>{place.openNow ? "Đang mở cửa" : "Đang đóng cửa"}</small>
                        )}
                        <div className="hd-place-actions">
                          <button type="button" onClick={() => setRoute(place)}>
                            Tính đường đi
                          </button>
                          <a href={place.url} target="_blank" rel="noreferrer">
                            Google Maps ↗
                          </a>
                        </div>
                      </div>
                    </article>
                  ))}
                </div>
              )}
              {active && <GoogleAttribution places={places} />}
            </div>
          </div>
        </>
      )}
      {route && (
        <WalkingRoute
          key={route.lat + ":" + route.lng}
          hotelId={hotelId}
          target={route}
          onClose={() => setRoute(null)}
        />
      )}
    </section>
  );
}

function WalkingRoute({
  hotelId,
  target,
  onClose,
}: {
  hotelId: string;
  target: { name: string; lat: number; lng: number };
  onClose: () => void;
}) {
  const [mode, setMode] = useState<"WALK" | "DRIVE">("WALK");
  const [route, setRoute] = useState<Awaited<ReturnType<typeof getWalkingRoute>> | null>(
    null,
  );
  const [busy, setBusy] = useState(false);
  async function calculate() {
    if (busy) return;
    setBusy(true);
    setRoute(null);
    try {
      setRoute(await getWalkingRoute(hotelId, target.lat, target.lng, mode));
    } catch (error) {
      notifyPopup(getAdminApiError(error), { kind: "error" });
    } finally {
      setBusy(false);
    }
  }
  return (
    <PopupDialog title={"Đường đi đến " + target.name} onClose={onClose} busy={busy}>
      <div className="hd-route">
        <p>Xuất phát từ khách sạn.</p>
        <label>
          Di chuyển
          <select
            value={mode}
            disabled={busy}
            onChange={(event) => {
              setMode(event.target.value as "WALK" | "DRIVE");
              setRoute(null);
            }}
          >
            <option value="WALK">Đi bộ</option>
            <option value="DRIVE">Ô tô</option>
          </select>
        </label>
        <button
          type="button"
          className="hd-button"
          disabled={busy}
          onClick={() => void calculate()}
        >
          {busy ? "Đang tính tuyến..." : "Tính khoảng cách & thời gian"}
        </button>
        {route && (
          <div className="hd-route-result">
            <strong>{meters(route.distanceMeters)}</strong>
            <span>
              Khoảng {Math.max(1, Math.ceil(route.durationSeconds / 60))} phút theo tuyến
              đường
            </span>
            <a href={route.url} target="_blank" rel="noreferrer" className="hd-button">
              Mở chỉ đường ↗
            </a>
            <GoogleAttribution />
          </div>
        )}
      </div>
    </PopupDialog>
  );
}