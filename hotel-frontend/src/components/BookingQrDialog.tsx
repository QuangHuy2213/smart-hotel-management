import VoynestaLogo from './VoynestaLogo';
import { useEffect, useRef, useState } from "react";
import http from "../api/http";
import { getAdminApiError } from "../admin/services/admin.service";
import { notifyPopup, PopupDialog } from "./RealtimeToast";
import "./HotelDiscovery.css";

interface QrInfo {
  code: string;
  hotelName: string;
  value: string;
  expiresAt: string;
}
type Decoder = (typeof import("jsqr"))["default"];
let decoder: Promise<Decoder> | null = null;
const loadDecoder = () =>
  (decoder ??= import("jsqr")
    .then((module) => module.default)
    .catch((error: unknown) => {
      decoder = null;
      throw error;
    }));

export function BookingPassCard({ bookingId }: { bookingId: string }) {
  const [info, setInfo] = useState<QrInfo | null>(null);
  const [image, setImage] = useState('');
  const [loading, setLoading] = useState(true);
  const [reload, setReload] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true); setInfo(null); setImage('');
    void http.get<QrInfo>(`/bookings/${encodeURIComponent(bookingId)}/qr`, {
      signal: controller.signal,
    }).then(async ({ data }) => {
      if (!data.value || !data.code) throw new Error('Mã nhận phòng chưa hợp lệ.');
      const { default: QRCode } = await import('qrcode');
      const url = await QRCode.toDataURL(data.value, {
        width: 440, margin: 4, errorCorrectionLevel: 'M',
        color: { dark: '#0b3445', light: '#ffffff' },
      });
      if (!controller.signal.aborted) { setInfo(data); setImage(url); }
    }).catch((error: unknown) => {
      if (!controller.signal.aborted)
        notifyPopup(getAdminApiError(error), { kind: 'error' });
    }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [bookingId, reload]);
  return <section className="voy-booking-pass" aria-label="Mã nhận phòng VOYNESTA">
    <header><VoynestaLogo size={40} />
      <div><b>VOYNESTA PASS</b><span>Mã xác nhận đặt phòng</span></div></header>
    {loading ? <p className="voy-pass-state" role="status">Đang tải mã xác nhận…</p>
      : image && info ? <>
        <div className="voy-pass-qr"><img src={image}
          alt={`QR tra cứu đặt phòng ${info.code}`} width="230" height="230" /></div>
        <strong className="voy-pass-code">{info.code}</strong>
        <p>{info.hotelName}</p>
        <ol><li>Đưa mã QR hoặc mã đặt phòng cho lễ tân.</li>
          <li>Xuất trình giấy tờ của người nhận phòng để đối chiếu.</li></ol>
        <small>Hiệu lực đến {new Date(info.expiresAt).toLocaleString('vi-VN', {
          timeZone: 'Asia/Ho_Chi_Minh',
        })}</small>
        <a className="voy-pass-download" href={image}
          download={`VOYNESTA-QR-${info.code}.png`}>↓ Tải mã nhận phòng</a>
      </> : <p className="voy-pass-state">Chưa tải được QR. Bạn vẫn có thể dùng mã đặt phòng.</p>}
    <button type="button" className="voy-pass-refresh" disabled={loading}
      onClick={() => setReload((value) => value + 1)}>↻ Tạo lại mã QR</button>
    <p className="voy-pass-note">Mã này dùng để tra cứu tại lễ tân.
      Nhận phòng được khách sạn xác nhận theo thông tin đặt phòng.</p>
  </section>;
}

export function CustomerBookingQrDialog({ bookingId, onClose }: {
  bookingId: string; onClose: () => void;
}) {
  return <PopupDialog title="Mã xác nhận đặt phòng" onClose={onClose}>
    <BookingPassCard bookingId={bookingId} />
  </PopupDialog>;
}

export function StaffBookingLookupDialog({
  onClose,
  onOpen,
}: {
  onClose: () => void;
  onOpen: (id: string) => void;
}) {
  const [manual, setManual] = useState("");
  const [busy, setBusy] = useState(false);
  const [camera, setCamera] = useState(false);
  const [cameraReady, setCameraReady] = useState(false);
  const lock = useRef(false);
  const alive = useRef(true);
  const video = useRef<HTMLVideoElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const lookupRef = useRef<(value: string) => Promise<void>>(async () => {});

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  async function lookup(value: string, alreadyLocked = false) {
    if (!value.trim() || (lock.current && !alreadyLocked)) return;
    lock.current = true;
    setBusy(true);
    setCamera(false);
    try {
      const { data } = await http.post<{ id: string; code: string }>(
        "/management/front-desk/lookup",
        { value: value.trim() },
      );
      if (alive.current) onOpen(data.id);
    } catch (error) {
      if (alive.current) notifyPopup(getAdminApiError(error), { kind: "error" });
    } finally {
      lock.current = false;
      if (alive.current) setBusy(false);
    }
  }
  lookupRef.current = (value) => lookup(value);

  async function readImage(file: File) {
    if (lock.current) return;
    if (
      !["image/png", "image/jpeg", "image/webp"].includes(file.type) ||
      file.size > 8 * 1024 * 1024
    ) {
      notifyPopup("Chọn ảnh PNG, JPG hoặc WebP tối đa 8 MB.", { kind: "warning" });
      return;
    }
    lock.current = true;
    setBusy(true);
    setCamera(false);
    try {
      const jsQR = await loadDecoder();
      const bitmap = await createImageBitmap(file);
      try {
        const scale = Math.min(1, 1800 / Math.max(bitmap.width, bitmap.height));
        const canvas = document.createElement("canvas");
        canvas.width = Math.round(bitmap.width * scale);
        canvas.height = Math.round(bitmap.height * scale);
        const ctx = canvas.getContext("2d", { willReadFrequently: true });
        if (!ctx)
          throw new Error("Trình duyệt chưa hỗ trợ đọc ảnh QR. Hãy nhập mã booking.");
        ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
        const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height);
        const code = jsQR(pixels.data, pixels.width, pixels.height, {
          inversionAttempts: "attemptBoth",
        });
        if (!code?.data)
          throw new Error("Chưa đọc được QR. Hãy chọn ảnh rõ nét hoặc nhập mã booking.");
        if (alive.current) await lookup(code.data, true);
      } finally {
        bitmap.close();
      }
    } catch (error) {
      if (alive.current) notifyPopup(getAdminApiError(error), { kind: "error" });
    } finally {
      lock.current = false;
      if (alive.current) setBusy(false);
      if (fileInput.current) fileInput.current.value = "";
    }
  }

  useEffect(() => {
    if (!camera) return;
    let cancelled = false,
      frame = 0,
      stream: MediaStream | null = null,
      previous = 0;
    setCameraReady(false);
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    async function start() {
      try {
        const jsQR = await loadDecoder();
        if (!navigator.mediaDevices?.getUserMedia || !ctx)
          throw new Error(
            "Camera chưa sẵn sàng. Bạn có thể tải ảnh QR hoặc nhập mã booking.",
          );
        stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: "environment" },
            width: { ideal: 640 },
            height: { ideal: 480 },
          },
          audio: false,
        });
        if (cancelled) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }
        if (!video.current) return;
        video.current.srcObject = stream;
        await video.current.play();
        if (cancelled) return;
        setCameraReady(true);
        function scan(now: number) {
          if (cancelled) return;
          const source = video.current;
          if (
            source &&
            source.readyState >= 2 &&
            source.videoWidth > 0 &&
            source.videoHeight > 0 &&
            now - previous > 180 &&
            !lock.current
          ) {
            previous = now;
            const scale = Math.min(1, 800 / source.videoWidth);
            canvas.width = Math.round(source.videoWidth * scale);
            canvas.height = Math.round(source.videoHeight * scale);
            ctx!.drawImage(source, 0, 0, canvas.width, canvas.height);
            const pixels = ctx!.getImageData(0, 0, canvas.width, canvas.height);
            const code = jsQR(pixels.data, pixels.width, pixels.height, {
              inversionAttempts: "dontInvert",
            });
            if (code?.data) {
              void lookupRef.current(code.data);
              return;
            }
          }
          frame = window.requestAnimationFrame(scan);
        }
        frame = window.requestAnimationFrame(scan);
      } catch (error) {
        if (!cancelled) {
          setCamera(false);
          notifyPopup(getAdminApiError(error), { kind: "info" });
        }
      }
    }
    void start();
    return () => {
      cancelled = true;
      window.cancelAnimationFrame(frame);
      stream?.getTracks().forEach((track) => track.stop());
      if (video.current) video.current.srcObject = null;
    };
  }, [camera]);

  return (
    <PopupDialog title="Tra cứu booking bằng QR" onClose={onClose} busy={busy}>
      <div className="hd-qr-lookup">
        <p>Chọn ảnh QR, quét camera hoặc nhập mã để mở booking được cấp quyền.</p>
        <div className="hd-qr-actions">
          <button
            type="button"
            className="hd-button"
            disabled={busy}
            onClick={() => fileInput.current?.click()}
          >
            ↑ Chọn ảnh QR
          </button>
          <button
            type="button"
            className="hd-button hd-button-light"
            disabled={busy}
            onClick={() => setCamera((value) => !value)}
          >
            {camera ? "Tắt camera" : "Quét camera"}
          </button>
        </div>
        <input
          ref={fileInput}
          type="file"
          accept="image/png,image/jpeg,image/webp"
          hidden
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (file) void readImage(file);
          }}
        />
        {camera && (
          <div className="hd-qr-camera">
            <video ref={video} playsInline muted />
            <span>
              {cameraReady ? "Đưa QR vào giữa khung hình" : "Đang mở camera..."}
            </span>
          </div>
        )}
        <form
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            void lookup(manual);
          }}
        >
          <label>
            Mã booking
            <input
              value={manual}
              maxLength={30}
              disabled={busy}
              placeholder="Nhập mã trên phiếu xác nhận"
              onChange={(event) => setManual(event.target.value)}
            />
          </label>
          <button type="submit" className="hd-button" disabled={busy || !manual.trim()}>
            {busy ? "Đang tra cứu..." : "Mở booking"}
          </button>
        </form>
        <small>
          Sau khi tra cứu, kiểm tra thông tin và thực hiện nhận phòng trong chi tiết
          booking.
        </small>
      </div>
    </PopupDialog>
  );
}