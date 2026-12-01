import { useEffect, useRef, useState } from "react";
import * as L from "leaflet";
import "leaflet/dist/leaflet.css";
import type { MapArea, MapPoint } from "../services/discovery.service";
import "./HotelDiscovery.css";
import "./VoynestaOsmMap.css";

/**
 * OpenStreetMap + Leaflet. Giữ tên/export cũ để ExplorePage và HotelLocation
 * không phải thay toàn bộ giao diện hiện có.
 */
const validPosition = (p: MapPoint) =>
  Number.isFinite(p.lat) && Number.isFinite(p.lng) &&
  Math.abs(p.lat) <= 90 && Math.abs(p.lng) <= 180;

function textForHtml(value: string) {
  const span = document.createElement("span");
  span.textContent = value;
  return span.innerHTML;
}

export default function GoogleMapPanel({
  points,
  selectedId,
  onSelect,
  onSearchArea,
}: {
  points: MapPoint[];
  selectedId?: string;
  onSelect?: (id: string) => void;
  onSearchArea?: (bounds: MapArea) => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const [map, setMap] = useState<L.Map | null>(null);
  const [tileFailed, setTileFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  const markers = useRef<L.LayerGroup | null>(null);
  const selectHandler = useRef(onSelect);
  const lastFit = useRef("");
  selectHandler.current = onSelect;

  useEffect(() => {
    if (!host.current) return;
    let failures = 0;
    setTileFailed(false);
    const instance = L.map(host.current, {
      zoomControl: false,
      scrollWheelZoom: false, // Không chặn cuộn trang chi tiết khách sạn.
      preferCanvas: true,
    }).setView([16.2, 106.5], 6);

    const layer = L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19,
      attribution:
        '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap contributors</a>',
    });
    layer.on("tileerror", () => {
      failures += 1;
      if (failures >= 5) setTileFailed(true);
    });
    layer.on("tileload", () => {
      failures = 0;
      setTileFailed(false);
    });
    layer.addTo(instance);
    L.control.zoom({ position: "bottomright" }).addTo(instance);
    markers.current = L.layerGroup().addTo(instance);
    lastFit.current = "";
    setMap(instance);

    const frame = window.setTimeout(() => instance.invalidateSize(), 80);
    return () => {
      window.clearTimeout(frame);
      markers.current = null;
      instance.remove();
      setMap(null);
    };
  }, [retry]);

  useEffect(() => {
    if (!map || !markers.current) return;
    const valid = points.filter(validPosition);
    markers.current.clearLayers();
    for (const point of valid) {
      const kind = point.kind === "place" ? "place" : point.kind === "center" ? "center" : "hotel";
      const css = `hd-map-pin hd-map-pin--${kind}${point.id === selectedId ? " selected" : ""}`;
      const icon = L.divIcon({
        className: "hd-leaflet-icon",
        html: `<span class="${css}">${textForHtml(point.label)}</span>`,
        iconSize: [1, 1],
        iconAnchor: [0, 0],
      });
      L.marker([point.lat, point.lng], {
        icon,
        title: point.title,
        zIndexOffset: point.id === selectedId ? 1000 : kind === "hotel" ? 100 : 0,
      })
        .on("click", () => selectHandler.current?.(point.id))
        .bindTooltip(point.title, { direction: "top", offset: [0, -8] })
        .addTo(markers.current);
    }

    const key = valid.map((p) => `${p.id}:${p.lat}:${p.lng}`).join("|");
    if (valid.length && lastFit.current !== key) {
      lastFit.current = key;
      if (valid.length === 1) {
        map.setView([valid[0].lat, valid[0].lng], 16);
      } else {
        map.fitBounds(L.latLngBounds(valid.map((p) => [p.lat, p.lng] as L.LatLngTuple)), {
          padding: [45, 45],
          maxZoom: 16,
        });
      }
    }
  }, [map, points, selectedId]);

  const first = points.find(validPosition);
  const external = first
    ? `https://www.openstreetmap.org/?mlat=${first.lat}&mlon=${first.lng}#map=16/${first.lat}/${first.lng}`
    : "https://www.openstreetmap.org/";

  return (
    <div className="hd-map-shell">
      <div ref={host} className="hd-map-canvas" aria-label="Bản đồ OpenStreetMap hiển thị vị trí khách sạn và các địa điểm gần đó" />
      {onSearchArea && map && !tileFailed && (
        <button
          type="button"
          className="hd-map-area"
          onClick={() => {
            const b = map.getBounds();
            onSearchArea({ north: b.getNorth(), south: b.getSouth(), east: b.getEast(), west: b.getWest() });
          }}
        >
          ↻ Tìm trong khu vực này
        </button>
      )}
      {tileFailed && (
        <div className="hd-map-unavailable">
          <strong>Không tải được lớp bản đồ</strong>
          <p>Kiểm tra kết nối Internet hoặc mở bản đồ trực tiếp.</p>
          <a href={external} target="_blank" rel="noreferrer">Xem trên OpenStreetMap ↗</a>
          <button type="button" onClick={() => setRetry((value) => value + 1)}>Tải lại bản đồ</button>
        </div>
      )}
    </div>
  );
}

/** Attribution cho dữ liệu địa điểm. Bản đồ nền đã có attribution riêng của Leaflet. */
export function GoogleAttribution({
  places,
}: {
  places?: { attributions: { name: string; url: string }[] }[];
}) {
  if (places && places.length === 0) return null;
  const providers = [
    ...new Map(
      (places ?? []).flatMap((p) => p.attributions).map((p) => [p.name + p.url, p]),
    ).values(),
  ];
  const osm = providers.some((p) => p.name.toLowerCase().includes("openstreetmap"));
  return (
    <div className="hd-google-attribution">
      <span translate="no">{osm ? "Dữ liệu OpenStreetMap" : "Google Maps"}</span>
      {providers.map((p) => p.url ? (
        <a key={p.name + p.url} href={p.url} target="_blank" rel="noreferrer">{p.name}</a>
      ) : <span key={p.name}>{p.name}</span>)}
    </div>
  );
}
