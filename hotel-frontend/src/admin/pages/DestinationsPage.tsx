import LocalityCatalog from "../components/LocalityCatalog";
import DestinationCatalog from "../components/DestinationCatalog";
import "../components/DestinationCatalog.css";
import { useEffect, useState, type FormEvent } from "react";
import { confirmPopup, notifyPopup, PopupDialog } from "../../components/RealtimeToast";
import { getAdminApiError } from "../services/admin.service";
import {
  getDestinationCenters,
  saveDestinationCenter,
  type DestinationCenter,
} from "../../services/discovery.service";
import "../../components/HotelDiscovery.css";

function DestinationCenters() {
  const [rows, setRows] = useState<DestinationCenter[]>([]);
  const [selected, setSelected] = useState<DestinationCenter | null>(null);
  const [search, setSearch] = useState("");
  const [reload, setReload] = useState(0);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    void getDestinationCenters(controller.signal)
      .then((value) => {
        if (!controller.signal.aborted) setRows(value.data);
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) {
          setRows([]);
          notifyPopup(getAdminApiError(error), { kind: "error" });
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [reload]);
  const filtered = rows.filter((row) =>
    (row.name + " " + row.code + " " + (row.centerName ?? ""))
      .toLocaleLowerCase("vi-VN")
      .includes(search.trim().toLocaleLowerCase("vi-VN")),
  );
  return (
    <section className="hd-admin">
      <header className="hd-admin-heading">
        <div>
          <h1>Mốc trung tâm khu vực</h1>
          <p>Chọn mốc có tên cụ thể để khách biết khoảng cách được đo đến đâu.</p>
        </div>
        <button
          className="hd-button"
          type="button"
          disabled={loading}
          onClick={() => setReload((n) => n + 1)}
        >
          ↻ Làm mới
        </button>
      </header>
      <label className="hd-admin-search">
        Tìm tỉnh/thành hoặc mốc trung tâm
        <input value={search} onChange={(event) => setSearch(event.target.value)} />
      </label>
      {loading ? (
        <p className="hd-empty" role="status">
          Đang tải điểm đến...
        </p>
      ) : (
        <div className="hd-admin-table">
          <table>
            <thead>
              <tr>
                <th>Tỉnh / thành</th>
                <th>Mốc trung tâm</th>
                <th>Tọa độ</th>
                <th>Thao tác</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((row) => (
                <tr key={row.code}>
                  <td>
                    <b>{row.name}</b>
                    <small>Mã {row.code}</small>
                  </td>
                  <td>{row.centerName ?? "Chưa cấu hình"}</td>
                  <td>
                    {row.centerLatitude !== null
                      ? `${row.centerLatitude}, ${row.centerLongitude}`
                      : "—"}
                  </td>
                  <td>
                    <button
                      className="hd-button hd-button-light"
                      type="button"
                      onClick={() => setSelected(row)}
                    >
                      {row.centerName ? "Chỉnh sửa mốc" : "Cấu hình mốc"}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {!filtered.length && <p className="hd-empty">Chưa có tỉnh/thành phù hợp.</p>}
        </div>
      )}
      {selected && (
        <CenterEditor
          key={selected.code + ":" + selected.centerRevision}
          value={selected}
          onClose={() => setSelected(null)}
          onSaved={() => {
            setSelected(null);
            setReload((n) => n + 1);
          }}
        />
      )}
    </section>
  );
}

function CenterEditor({
  value,
  onClose,
  onSaved,
}: {
  value: DestinationCenter;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [name, setName] = useState(value.centerName ?? "");
  const [lat, setLat] = useState(value.centerLatitude ?? "");
  const [lng, setLng] = useState(value.centerLongitude ?? "");
  const [busy, setBusy] = useState(false);
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    if (
      name.trim().length < 2 ||
      name.trim().length > 180 ||
      !lat.trim() ||
      !lng.trim() ||
      !Number.isFinite(Number(lat)) ||
      !Number.isFinite(Number(lng)) ||
      Math.abs(Number(lat)) > 90 ||
      Math.abs(Number(lng)) > 180
    ) {
      notifyPopup(
        "Nhập tên mốc và tọa độ hợp lệ (vĩ độ −90 đến 90, kinh độ −180 đến 180).",
        { kind: "warning" },
      );
      return;
    }
    setBusy(true);
    try {
      const result = await saveDestinationCenter(value.code, {
        action: "SET",
        expectedRevision: value.centerRevision,
        name: name.trim(),
        lat: Number(lat),
        lng: Number(lng),
      });
      notifyPopup(result.message, { kind: "success" });
      onSaved();
    } catch (error) {
      notifyPopup(getAdminApiError(error), { kind: "error" });
    } finally {
      setBusy(false);
    }
  }
  async function clear() {
    if (
      busy ||
      !(await confirmPopup("Gỡ mốc trung tâm của " + value.name + "?", {
        confirmLabel: "Gỡ mốc",
        danger: true,
      }))
    )
      return;
    setBusy(true);
    try {
      const result = await saveDestinationCenter(value.code, {
        action: "CLEAR",
        expectedRevision: value.centerRevision,
      });
      notifyPopup(result.message, { kind: "success" });
      onSaved();
    } catch (error) {
      notifyPopup(getAdminApiError(error), { kind: "error" });
    } finally {
      setBusy(false);
    }
  }
  return (
    <PopupDialog title={"Mốc trung tâm · " + value.name} onClose={onClose} busy={busy}>
      <form
        className="hd-center-editor"
        noValidate
        onSubmit={(event) => void save(event)}
      >
        <label>
          Tên địa điểm
          <input
            value={name}
            maxLength={180}
            disabled={busy}
            placeholder="Tên quảng trường, công viên hoặc địa danh làm mốc"
            onChange={(event) => setName(event.target.value)}
          />
        </label>
        <label>
          Vĩ độ
          <input
            type="number"
            step="any"
            value={lat}
            disabled={busy}
            onChange={(event) => setLat(event.target.value)}
          />
        </label>
        <label>
          Kinh độ
          <input
            type="number"
            step="any"
            value={lng}
            disabled={busy}
            onChange={(event) => setLng(event.target.value)}
          />
        </label>
        <p>Mốc được hiển thị kèm tên; khoảng cách ban đầu tính theo đường thẳng.</p>
        <div>
          {value.centerName && (
            <button
              type="button"
              className="hd-button hd-button-light"
              onClick={() => void clear()}
              disabled={busy}
            >
              Gỡ mốc
            </button>
          )}
          <button type="submit" className="hd-button" disabled={busy}>
            {busy ? "Đang lưu..." : "Lưu mốc trung tâm"}
          </button>
        </div>
      </form>
    </PopupDialog>
  );
}
export default function DestinationsPage() {
  const [tab, setTab] = useState<"catalog" | "centers" | "provinces" | "districts">("catalog");
  return <main className="vd-page pms-page">
    <header className="vd-heading"><div><h1>Quản lý điểm đến</h1><p>Quản lý nội dung khám phá, danh mục địa phương và mốc trung tâm khu vực.</p></div></header>
    <nav className="vd-tabs" aria-label="Chức năng điểm đến">
      <button type="button" aria-pressed={tab === "catalog"} onClick={() => setTab("catalog")}>Danh mục điểm đến</button>
      <button type="button" aria-pressed={tab === "centers"} onClick={() => setTab("centers")}>Mốc trung tâm</button>
          <button type="button" aria-pressed={tab === "provinces"} onClick={() => setTab("provinces")}>Tỉnh/thành</button>
      <button type="button" aria-pressed={tab === "districts"} onClick={() => setTab("districts")}>Quận/huyện</button>
    </nav>
    {tab === "catalog" ? <DestinationCatalog /> : tab === "centers" ? <DestinationCenters /> : <LocalityCatalog key={tab} kind={tab} />}
  </main>;
}
