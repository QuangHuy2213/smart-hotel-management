import SearchableHotelSelect from '../../components/SearchableHotelSelect';
import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { Link } from "react-router-dom";
import {
  getAdminHotels,
  type AdminHotel,
} from "../../admin/services/hotel-admin.service";
import { getAdminApiError } from "../../admin/services/admin.service";
import { confirmPopup, notifyPopup, PopupDialog } from "../../components/RealtimeToast";
import { useAuthStore } from "../../stores/auth.store";
import {
  actOnRoomTask,
  createRoomTask,
  dateInput,
  getRoomTask,
  getRoomTasks,
  getTaskOptions,
  overdue,
  taskDate,
  TASK_ACTIONS,
  TASK_HISTORY_LABELS,
  TASK_KINDS,
  TASK_PRIORITIES,
  TASK_STATUSES,
  updateRoomTask,
  type CreateTask,
  type RoomTask,
  type TaskAction,
  type TaskDetail,
  type TaskKind,
  type TaskList,
  type TaskOptions,
  type TaskPriority,
  type TaskStatus,
  type UpdateTask,
} from "../services/room-operations.service";
import "./RoomOperationsPage.css";

const ROOM_STATES: Record<string, string> = {
  AVAILABLE: "Sẵn sàng",
  OCCUPIED: "Đang có khách",
  CLEANING: "Chờ / đang dọn",
  MAINTENANCE: "Đang bảo trì",
  OUT_OF_SERVICE: "Ngừng phục vụ",
};
const ACTIVE: TaskStatus[] = ["OPEN", "IN_PROGRESS", "REVIEW"];
const EMPTY_CREATE: CreateTask = {
  roomId: "",
  kind: "CLEANING",
  title: "",
  description: "",
  priority: "NORMAL",
  blocksRoom: true,
  assigneeId: null,
  dueAt: null,
};
type Draft = Omit<UpdateTask, "revision">;
function draftOf(task: RoomTask): Draft {
  return {
    title: task.title,
    description: task.description,
    priority: task.priority,
    assigneeId: task.assigneeId,
    dueAt: dateInput(task.dueAt),
    ...(task.status === "IN_PROGRESS" && {
      checklist: task.checklist.map(({ key, done }) => ({ key, done })),
    }),
  };
}
function asIso(value: string | null) {
  return value ? new Date(value).toISOString() : null;
}

export default function RoomOperationsPage() {
  const actorId = useAuthStore((state) => state.user?.id);
  const [hotels, setHotels] = useState<AdminHotel[]>([]);
  const [hotelId, setHotelId] = useState("");
  useEffect(() => {
    if (actorId && hotelId && hotels.some((hotel) => hotel.id === hotelId)) {
      localStorage.setItem(`front-desk-hotel:${actorId}`, hotelId);
    }
  }, [actorId, hotelId, hotels]);
  const [options, setOptions] = useState<TaskOptions | null>(null);
  const [data, setData] = useState<TaskList | null>(null);
  const [loading, setLoading] = useState(false);
  const [optionsLoading, setOptionsLoading] = useState(false);
  const [reload, setReload] = useState(0);
  const [page, setPage] = useState(1);
  const [kind, setKind] = useState<TaskKind | "">("");
  const [status, setStatus] = useState<TaskStatus | "">("");
  const [priority, setPriority] = useState<TaskPriority | "">("");
  const [assigneeId, setAssigneeId] = useState("");
  const [onlyOverdue, setOnlyOverdue] = useState(false);
  const [search, setSearch] = useState("");
  const [appliedSearch, setAppliedSearch] = useState("");
  const [creating, setCreating] = useState(false);
  const [values, setValues] = useState<CreateTask>({ ...EMPTY_CREATE });
  const [detailId, setDetailId] = useState("");
  const [detail, setDetail] = useState<TaskDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);
  const quickLock = useRef(false);
  const [reasonAction, setReasonAction] = useState<"CANCEL" | "REOPEN" | "">("");
  const [reason, setReason] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      const first = await getAdminHotels({ page: 1, limit: 50 }, controller.signal);
      const rows = [...first.data];
      for (let index = 2; index <= first.meta.totalPages; index++) {
        rows.push(
          ...(await getAdminHotels({ page: index, limit: 50 }, controller.signal)).data,
        );
      }
      if (!controller.signal.aborted) {
        setHotels(rows);
        setHotelId(rows.find((hotel) => hotel.id === localStorage.getItem(`front-desk-hotel:${actorId}`))?.id ?? rows[0]?.id ?? '');
      }
    })().catch((error: unknown) => {
      if (!controller.signal.aborted)
        notifyPopup(getAdminApiError(error), { kind: "error" });
    });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    setOptions(null);
    if (!hotelId) return;
    const controller = new AbortController();
    setOptionsLoading(true);
    void getTaskOptions(hotelId, controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) setOptions(result);
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted)
          notifyPopup(getAdminApiError(error), { kind: "error" });
      })
      .finally(() => {
        if (!controller.signal.aborted) setOptionsLoading(false);
      });
    return () => controller.abort();
  }, [hotelId, reload]);

  useEffect(() => {
    setData(null);
    if (!hotelId) return;
    const controller = new AbortController();
    setLoading(true);
    void getRoomTasks(
      {
        hotelId,
        page,
        limit: 12,
        ...(kind && { kind }),
        ...(status && { status }),
        ...(priority && { priority }),
        ...(assigneeId && { assigneeId }),
        ...(onlyOverdue && { overdue: "true" }),
        ...(appliedSearch && { search: appliedSearch }),
      },
      controller.signal,
    )
      .then((result) => {
        if (!controller.signal.aborted) {
          const lastPage = Math.max(1, result.meta.totalPages);
          if (page > lastPage) setPage(lastPage);
          else setData(result);
        }
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted)
          notifyPopup(getAdminApiError(error), { kind: "error" });
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [
    hotelId,
    page,
    kind,
    status,
    priority,
    assigneeId,
    onlyOverdue,
    appliedSearch,
    reload,
  ]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible" && !creating && !detailId) {
        setReload((value) => value + 1);
      }
    }, 30000);
    return () => window.clearInterval(timer);
  }, [creating, detailId]);

  useEffect(() => {
    setDetail(null);
    setDraft(null);
    setReasonAction("");
    setReason("");
    if (!detailId) return;
    const controller = new AbortController();
    setDetailLoading(true);
    void getRoomTask(detailId, controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) {
          setDetail(result);
          setDraft(draftOf(result.task));
        }
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) {
          notifyPopup(getAdminApiError(error), { kind: "error" });
          setDetailId("");
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setDetailLoading(false);
      });
    return () => controller.abort();
  }, [detailId]);

  const task = detail?.task;
  const closed = Boolean(task && !ACTIVE.includes(task.status));
  const dirty = Boolean(
    task && draft && JSON.stringify(draftOf(task)) !== JSON.stringify(draft),
  );
  const checklistDone = task?.checklist.filter((item) =>
    draft?.checklist?.find((row) => row.key === item.key)?.done ?? item.done,
  ).length ?? 0;
  const checklistReady = Boolean(task?.checklist.length && checklistDone === task.checklist.length);
  const room = options?.rooms.find((item) => item.id === values.roomId);
  const summary = data?.summary;
  const metrics = [
    ["Chờ xử lý", summary?.counts.OPEN, "open"],
    ["Đang thực hiện", summary?.counts.IN_PROGRESS, "progress"],
    ["Chờ kiểm tra", summary?.counts.REVIEW, "review"],
    ["Hoàn tất hôm nay", summary?.completedToday, "done"],
    ["Đang quá hạn", summary?.overdue, "late"],
  ];

  function startCreate() {
    setValues({
      ...EMPTY_CREATE,
      kind: kind || "CLEANING",
      ...(kind === "MAINTENANCE" && { blocksRoom: false }),
    });
    setCreating(true);
  }
  function refresh() {
    setReload((value) => value + 1);
  }
  async function closeDetail() {
    if (busy) return;
    if (dirty && !(await confirmPopup("Đóng và bỏ những thay đổi chưa lưu?"))) return;
    setDetailId("");
  }
  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    if (values.title.trim().length < 2 || !values.roomId) {
      notifyPopup("Chọn phòng và nhập tiêu đề ít nhất 2 ký tự.", { kind: "warning" });
      return;
    }
    if (room?.status === "OCCUPIED" && values.blocksRoom) {
      notifyPopup(
        "Phòng đang có khách. Bỏ khóa phòng để ghi nhận sự cố hoặc xử lý chuyển/trả phòng trước.",
        {
          kind: "warning",
        },
      );
      return;
    }
    setBusy(true);
    try {
      const result = await createRoomTask({
        ...values,
        title: values.title.trim(),
        dueAt: asIso(values.dueAt),
      });
      notifyPopup(result.message, { kind: "success" });
      setCreating(false);
      refresh();
      setDetailId(result.task.id);
    } catch (error) {
      notifyPopup(getAdminApiError(error), { kind: "error" });
    } finally {
      setBusy(false);
    }
  }
  async function reloadDetail(id: string) {
    const result = await getRoomTask(id);
    setDetail(result);
    setDraft(draftOf(result.task));
    refresh();
  }
  async function save() {
    if (!task || !draft || busy) return;
    setBusy(true);
    try {
      const result = await updateRoomTask(task.id, {
        ...draft,
        revision: task.revision,
        dueAt: asIso(draft.dueAt),
      });
      setDetail((current) => (current ? { ...current, task: result.task } : current));
      setDraft(draftOf(result.task));
      notifyPopup(result.message, { kind: "success" });
      await reloadDetail(task.id);
    } catch (error) {
      notifyPopup(getAdminApiError(error), { kind: "error" });
    } finally {
      setBusy(false);
    }
  }
  async function quickAction(item: RoomTask, action: "START" | "APPROVE") {
    if (busy || loading || quickLock.current || detailId || creating) return;
    if (action === "START" && item.status !== "OPEN") return;
    if (action === "APPROVE" && (item.status !== "REVIEW" || !item.checklist.length ||
      !item.checklist.every((row) => row.done))) return;
    quickLock.current = true;
    setBusy(true);
    try {
      if (action === "APPROVE" && !(await confirmPopup(
        `Xác nhận bạn đã trực tiếp kiểm tra phòng ${item.room.roomNumber} và công việc đạt yêu cầu? ` +
        (item.kind === "MAINTENANCE" ? "Phòng khóa có thể chuyển sang chờ dọn." : "Phòng chỉ mở lại nếu đủ điều kiện."),
        { confirmLabel: "Kiểm tra đạt" },
      ))) return;
      const result = await actOnRoomTask(item.id, item.revision, action);
      notifyPopup(result.message, { kind: "success" });
      if (action === "START") setDetailId(item.id);
    } catch (error) {
      notifyPopup(getAdminApiError(error), { kind: "error" });
    } finally {
      refresh();
      quickLock.current = false;
      setBusy(false);
    }
  }

  async function saveAndSubmit() {
    if (!task || !draft || task.status !== "IN_PROGRESS" || busy || quickLock.current || !checklistReady) return;
    quickLock.current = true;
    setBusy(true);
    let saved = false;
    try {
      if (!(await confirmPopup("Xác nhận đã thực hiện đầy đủ checklist và gửi phòng để kiểm tra?", {
        confirmLabel: "Gửi kiểm tra",
      }))) return;
      let revision = task.revision;
      if (dirty) {
        const updated = await updateRoomTask(task.id, {
          ...draft, revision, dueAt: asIso(draft.dueAt),
        });
        revision = updated.task.revision;
        saved = true;
        setDetail((current) => current ? { ...current, task: updated.task } : current);
        setDraft(draftOf(updated.task));
      }
      const result = await actOnRoomTask(task.id, revision, "SUBMIT");
      setDetail((current) => current ? { ...current, task: result.task } : current);
      setDraft(draftOf(result.task));
      notifyPopup(result.message, { kind: "success" });
      setDetailId("");
    } catch (error) {
      notifyPopup((saved ? "Đã lưu checklist, chưa gửi kiểm tra. " : "") + getAdminApiError(error), { kind: "error" });
    } finally {
      refresh();
      quickLock.current = false;
      setBusy(false);
    }
  }

  async function act(action: TaskAction) {
    if (!task || busy) return;
    if (dirty) {
      notifyPopup("Hãy lưu thay đổi trước khi chuyển trạng thái.", { kind: "warning" });
      return;
    }
    if ((action === "CANCEL" || action === "REOPEN") && reasonAction !== action) {
      setReasonAction(action);
      setReason("");
      return;
    }
    if (["CANCEL", "REOPEN"].includes(action) && reason.trim().length < 3) {
      notifyPopup("Nhập lý do ít nhất 3 ký tự.", { kind: "warning" });
      return;
    }
    const prompt =
      action === "APPROVE"
        ? task.kind === "MAINTENANCE"
          ? "Xác nhận bảo trì đạt? Nếu đang khóa, phòng sẽ chuyển sang chờ dọn."
          : "Xác nhận đã kiểm tra phòng? Phòng đủ điều kiện sẽ trở lại sẵn sàng."
        : action === "CANCEL"
          ? "Hủy công việc này? Trạng thái phòng được giữ nguyên để kiểm tra."
          : `${TASK_ACTIONS[action]} công việc này?`;
    if (!(await confirmPopup(prompt))) return;
    setBusy(true);
    try {
      const result = await actOnRoomTask(task.id, task.revision, action, reason.trim());
      setDetail((current) => (current ? { ...current, task: result.task } : current));
      setDraft(draftOf(result.task));
      setReasonAction("");
      setReason("");
      notifyPopup(result.message, { kind: "success" });
      await reloadDetail(task.id);
    } catch (error) {
      notifyPopup(getAdminApiError(error), { kind: "error" });
    } finally {
      setBusy(false);
    }
  }
  function setFilter(action: () => void) {
    action();
    setPage(1);
  }

  return (
    <main className="ops-page pms-page pms-operations">
      <header className="ops-hero">
        <div>
          
          <h1>Buồng phòng & bảo trì</h1>
          <span>Giao việc rõ ràng. Kiểm tra phòng trước khi đón khách tiếp theo.</span>
        </div>
        <div className="ops-actions">
          <button
            type="button"
            className="ops-secondary"
            disabled={loading || busy}
            onClick={refresh}
          >
            ↻ Làm mới
          </button>
          <button
            type="button"
            disabled={!options || optionsLoading || busy}
            onClick={startCreate}
          >
            ＋ Tạo công việc
          </button>
        </div>
      </header>
      <div className="ops-hotel-bar">
        <label>
          Khách sạn
          <SearchableHotelSelect
            value={hotelId}
            disabled={busy}
            onChange={(event) => {
              setHotelId(event.target.value);
              setPage(1);
              setAssigneeId("");
            }}
          >
            {!hotels.length && <option value="">Chưa có khách sạn được cấp quyền</option>}
            {hotels.map((hotel) => (
              <option key={hotel.id} value={hotel.id}>
                {hotel.name}
              </option>
            ))}
          </SearchableHotelSelect>
        </label>
        <Link to="/partner/rooms">← Sơ đồ phòng lễ tân</Link>
        <small>Tự làm mới mỗi 30 giây khi trang đang mở.</small>
      </div>
      <section className="ops-metrics" aria-label="Tình hình toàn khách sạn">
        {metrics.map(([label, value, variant]) => (
          <article key={String(label)} className={`ops-metric ops-metric--${variant}`}>
            <span>{label}</span>
            <strong>{loading ? "…" : Number(value ?? 0).toLocaleString("vi-VN")}</strong>
          </article>
        ))}
      </section>
      <section className="ops-workspace">
        <div className="ops-section-heading">
          <div>
            <h2>Bảng công việc</h2>
            <p>
              {data
                ? `${data.meta.total} công việc khớp bộ lọc`
                : "Theo dõi dọn phòng và xử lý sự cố"}
            </p>
          </div>
          <div className="ops-kind-tabs">
            {(["", "CLEANING", "MAINTENANCE"] as const).map((value) => (
              <button
                key={value}
                type="button"
                className={kind === value ? "is-active" : ""}
                onClick={() => setFilter(() => setKind(value))}
              >
                {value ? TASK_KINDS[value] : "Tất cả"}
              </button>
            ))}
          </div>
        </div>
        <form
          className="ops-filters"
          onSubmit={(event) => {
            event.preventDefault();
            setFilter(() => setAppliedSearch(search.trim()));
          }}
        >
          <label className="ops-search">
            Tìm công việc
            <input
              value={search}
              maxLength={100}
              placeholder="Số phòng hoặc tiêu đề..."
              onChange={(event) => setSearch(event.target.value)}
            />
          </label>
          <label>
            Trạng thái
            <select
              value={status}
              onChange={(event) =>
                setFilter(() => setStatus(event.target.value as TaskStatus | ""))
              }
            >
              <option value="">Tất cả trạng thái</option>
              {Object.entries(TASK_STATUSES).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label>
            Ưu tiên
            <select
              value={priority}
              onChange={(event) =>
                setFilter(() => setPriority(event.target.value as TaskPriority | ""))
              }
            >
              <option value="">Tất cả mức độ</option>
              {Object.entries(TASK_PRIORITIES).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label>
            Người phụ trách
            <select
              value={assigneeId}
              onChange={(event) => setFilter(() => setAssigneeId(event.target.value))}
            >
              <option value="">Tất cả nhân viên</option>
              {options?.staff.map((staff) => (
                <option key={staff.id} value={staff.id}>
                  {staff.fullName}
                  {staff.id === actorId ? " (tôi)" : ""}
                </option>
              ))}
            </select>
          </label>
          <button type="submit">Tìm kiếm</button>
        </form>
        <div className="ops-state-tabs">
          <label className="ops-checkbox">
            <input
              type="checkbox"
              checked={onlyOverdue}
              onChange={(event) => setFilter(() => setOnlyOverdue(event.target.checked))}
            />
            Chỉ việc quá hạn
          </label>
          <button
            type="button"
            className="ops-text-button"
            onClick={() =>
              setFilter(() => {
                setKind("");
                setStatus("");
                setPriority("");
                setAssigneeId("");
                setOnlyOverdue(false);
                setSearch("");
                setAppliedSearch("");
              })
            }
          >
            Đặt lại bộ lọc
          </button>
        </div>
        {loading ? (
          <div className="ops-empty" role="status">
            Đang tải công việc...
          </div>
        ) : !hotelId ? (
          <div className="ops-empty">Chưa có khách sạn trong phạm vi quản lý.</div>
        ) : !data ? (
          <div className="ops-empty">Chưa tải được dữ liệu. Nhấn Làm mới để thử lại.</div>
        ) : !data.data.length ? (
          <div className="ops-empty">
            <strong>Chưa có công việc khớp bộ lọc</strong>
            <p>
              Việc dọn sẽ được tạo khi trả phòng. Bạn cũng có thể tạo thủ công cho phòng
              cần xử lý.
            </p>
          </div>
        ) : (
          <div className="ops-grid">
            {data.data.map((item) => {
              const done = item.checklist.filter((row) => row.done).length;
              return (
                <article
                  key={item.id}
                  className={`ops-card ops-fast-card ${overdue(item) ? "is-overdue" : ""}`}
                >
                  <div className="ops-card-top">
                    <span className="ops-room-number">{item.room.roomNumber}</span>
                    <span
                      className={`ops-badge ops-priority--${item.priority.toLowerCase()}`}
                    >
                      {TASK_PRIORITIES[item.priority]}
                    </span>
                  </div>
                  <small>
                    {TASK_KINDS[item.kind]} · {item.room.roomType.name} · Tầng{" "}
                    {item.room.floor ?? "—"}
                  </small>
                  <h3>{item.title}</h3>
                  <span className={`ops-badge ops-status--${item.status.toLowerCase()}`}>
                    {TASK_STATUSES[item.status]}
                  </span>
                  <div className="ops-progress">
                    <span
                      style={{
                        width: `${item.checklist.length ? (done / item.checklist.length) * 100 : 0}%`,
                      }}
                    />
                  </div>
                  <div className="ops-card-row">
                    <span>Checklist</span>
                    <strong>
                      {done}/{item.checklist.length}
                    </strong>
                  </div>
                  <div className="ops-card-row">
                    <span>Phụ trách</span>
                    <strong>{item.assignee?.fullName ?? "Chưa phân công"}</strong>
                  </div>
                  <div className={`ops-card-row ${overdue(item) ? "ops-late" : ""}`}>
                    <span>{overdue(item) ? "Quá hạn" : "Hạn hoàn thành"}</span>
                    <strong>{taskDate(item.dueAt)}</strong>
                  </div>
                  <div className="ops-card-bottom">
                    <span>
                      {item.blocksRoom ? "◉ Có khóa phòng" : "○ Không khóa phòng"}
                    </span>
                  </div>
                  <div className="ops-fast-actions">
                    {item.status === "OPEN" && <button type="button" disabled={busy || loading}
                      onClick={() => void quickAction(item, "START")}>Bắt đầu</button>}
                    {item.status === "IN_PROGRESS" && <button type="button" disabled={busy || loading}
                      onClick={() => setDetailId(item.id)}>Tiếp tục checklist</button>}
                    {item.status === "REVIEW" && <button type="button" disabled={busy || loading || !item.checklist.length || done !== item.checklist.length}
                      onClick={() => void quickAction(item, "APPROVE")}>✓ Kiểm tra đạt</button>}
                    <button type="button" className="ops-secondary" disabled={busy}
                      onClick={() => setDetailId(item.id)}>Xem chi tiết</button>
                  </div>
                </article>
              );
            })}
          </div>
        )}
        {data && data.meta.totalPages > 1 && (
          <nav className="ops-pagination" aria-label="Phân trang công việc">
            <button
              type="button"
              className="ops-secondary"
              disabled={page <= 1 || loading}
              onClick={() => setPage((value) => value - 1)}
            >
              ← Trước
            </button>
            <span>
              Trang {page} / {data.meta.totalPages}
            </span>
            <button
              type="button"
              className="ops-secondary"
              disabled={page >= data.meta.totalPages || loading}
              onClick={() => setPage((value) => value + 1)}
            >
              Sau →
            </button>
          </nav>
        )}
      </section>

      {creating && (
        <PopupDialog
          title="Tạo công việc mới"
          busy={busy}
          onClose={() => setCreating(false)}
        >
          <form className="ops-dialog" onSubmit={(event) => void create(event)}>
            <div className="ops-form-grid">
              <label>
                Loại công việc
                <select
                  value={values.kind}
                  disabled={busy}
                  onChange={(event) => {
                    const next = event.target.value as TaskKind;
                    setValues((current) => ({
                      ...current,
                      kind: next,
                      blocksRoom: next === "CLEANING",
                    }));
                  }}
                >
                  {Object.entries(TASK_KINDS).map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Phòng
                <select
                  required
                  value={values.roomId}
                  disabled={busy}
                  onChange={(event) =>
                    setValues({ ...values, roomId: event.target.value })
                  }
                >
                  <option value="">Chọn phòng</option>
                  {options?.rooms.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.roomNumber} · {item.roomType.name} ·{" "}
                      {ROOM_STATES[item.status] ?? item.status}
                      {!item.isActive ? " · Đã ngừng hoạt động" : ""}
                    </option>
                  ))}
                </select>
              </label>
              <label className="ops-full">
                Tiêu đề
                <input
                  required
                  minLength={2}
                  maxLength={180}
                  value={values.title}
                  disabled={busy}
                  placeholder="Ví dụ: Dọn phòng sau trả / Điều hòa không lạnh"
                  onChange={(event) =>
                    setValues({ ...values, title: event.target.value })
                  }
                />
              </label>
              <label>
                Ưu tiên
                <select
                  value={values.priority}
                  disabled={busy}
                  onChange={(event) =>
                    setValues({ ...values, priority: event.target.value as TaskPriority })
                  }
                >
                  {Object.entries(TASK_PRIORITIES).map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Giao cho
                <select
                  value={values.assigneeId ?? ""}
                  disabled={busy}
                  onChange={(event) =>
                    setValues({ ...values, assigneeId: event.target.value || null })
                  }
                >
                  <option value="">Chưa phân công</option>
                  {options?.staff.map((staff) => (
                    <option key={staff.id} value={staff.id}>
                      {staff.fullName}
                    </option>
                  ))}
                </select>
              </label>
              <label className="ops-full">
                Hạn hoàn thành
                <input
                  type="datetime-local"
                  value={values.dueAt ?? ""}
                  disabled={busy}
                  onChange={(event) =>
                    setValues({ ...values, dueAt: event.target.value || null })
                  }
                />
              </label>
              <label className="ops-full">
                Mô tả / yêu cầu
                <textarea
                  rows={4}
                  maxLength={2000}
                  value={values.description}
                  disabled={busy}
                  onChange={(event) =>
                    setValues({ ...values, description: event.target.value })
                  }
                />
              </label>
            </div>
            <label className="ops-checkbox">
              <input
                type="checkbox"
                checked={values.blocksRoom}
                disabled={busy}
                onChange={(event) =>
                  setValues({ ...values, blocksRoom: event.target.checked })
                }
              />
              Khóa phòng trong khi xử lý
            </label>
            <p className="ops-help">
              Bảo trì có khóa sẽ ngừng bán phòng. Dọn có khóa chuyển phòng sang chờ dọn.
              Với phòng đang có khách, chỉ ghi nhận công việc không khóa; không tự thay
              đổi trạng thái lưu trú.
            </p>
            {room?.operationsTasks.some((item) => item.kind === values.kind) && (
              <p className="ops-help">
                Phòng đã có công việc cùng loại đang mở. Hãy đóng hộp thoại và xử lý công
                việc hiện tại.
              </p>
            )}
            <div className="ops-dialog-actions">
              <button
                type="button"
                className="ops-secondary"
                disabled={busy}
                onClick={() => setCreating(false)}
              >
                Hủy
              </button>
              <button
                type="submit"
                disabled={
                  busy ||
                  Boolean(room?.operationsTasks.some((item) => item.kind === values.kind))
                }
              >
                {busy ? "Đang tạo..." : "Tạo công việc"}
              </button>
            </div>
          </form>
        </PopupDialog>
      )}

      {detailId && (
        <PopupDialog
          title={
            task
              ? `Phòng ${task.room.roomNumber} · ${TASK_KINDS[task.kind]}`
              : "Chi tiết công việc"
          }
          busy={busy}
          onClose={() => void closeDetail()}
        >
          {detailLoading || !task || !draft ? (
            <p role="status">Đang tải chi tiết...</p>
          ) : (
            <div className="ops-dialog">
              <div className="ops-detail-badges">
                <span className={`ops-badge ops-status--${task.status.toLowerCase()}`}>
                  {TASK_STATUSES[task.status]}
                </span>
                <span className="ops-badge">
                  Phòng: {ROOM_STATES[task.room.status] ?? task.room.status}
                </span>
                <span className="ops-badge">
                  {task.blocksRoom ? "Có khóa phòng" : "Không khóa phòng"}
                </span>
              </div>
              <fieldset disabled={busy || closed} className="ops-fieldset">
                <details className="ops-edit-details">
                  <summary>Thông tin công việc & phân công</summary>
                  <div className="ops-form-grid">
                  <label className="ops-full">
                    Tiêu đề
                    <input
                      value={draft.title}
                      maxLength={180}
                      onChange={(event) =>
                        setDraft({ ...draft, title: event.target.value })
                      }
                    />
                  </label>
                  <label>
                    Ưu tiên
                    <select
                      value={draft.priority}
                      onChange={(event) =>
                        setDraft({
                          ...draft,
                          priority: event.target.value as TaskPriority,
                        })
                      }
                    >
                      {Object.entries(TASK_PRIORITIES).map(([value, label]) => (
                        <option key={value} value={value}>
                          {label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Người phụ trách
                    <select
                      value={draft.assigneeId ?? ""}
                      onChange={(event) =>
                        setDraft({ ...draft, assigneeId: event.target.value || null })
                      }
                    >
                      <option value="">Chưa phân công</option>
                      {task.assignee &&
                        !options?.staff.some((staff) => staff.id === task.assigneeId) && (
                          <option value={task.assignee.id}>
                            {task.assignee.fullName} (cần phân công lại)
                          </option>
                        )}
                      {options?.staff.map((staff) => (
                        <option key={staff.id} value={staff.id}>
                          {staff.fullName}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="ops-full">
                    Hạn hoàn thành
                    <input
                      type="datetime-local"
                      value={draft.dueAt ?? ""}
                      onChange={(event) =>
                        setDraft({ ...draft, dueAt: event.target.value || null })
                      }
                    />
                  </label>
                  <label className="ops-full">
                    Mô tả / ghi nhận xử lý
                    <textarea
                      rows={3}
                      maxLength={2000}
                      value={draft.description}
                      onChange={(event) =>
                        setDraft({ ...draft, description: event.target.value })
                      }
                    />
                  </label>
                  </div>
                </details>
                {task.status === "OPEN" && <div className="ops-start-strip">
                  <span>Bắt đầu công việc để đánh dấu checklist.</span>
                  <button type="button" disabled={busy || dirty} onClick={() => void act("START")}>Bắt đầu</button>
                </div>}
                <div className="ops-checklist-heading">
                  <h3>Checklist thực hiện</h3>
                  <strong>{checklistDone}/{task.checklist.length}</strong>
                </div>
                <div className="ops-progress ops-fast-progress"><span style={{ width: `${task.checklist.length ? checklistDone / task.checklist.length * 100 : 0}%` }} /></div>
                <div className="ops-checklist">
                  {task.checklist.map((item) => (
                    <label key={item.key}>
                      <input
                        type="checkbox"
                        disabled={task.status !== "IN_PROGRESS"}
                        checked={
                          draft.checklist?.find((row) => row.key === item.key)?.done ??
                          item.done
                        }
                        onChange={(event) =>
                          setDraft({
                            ...draft,
                            checklist: draft.checklist?.map((row) =>
                              row.key === item.key
                                ? { ...row, done: event.target.checked }
                                : row,
                            ),
                          })
                        }
                      />
                      <span>{item.label}</span>
                    </label>
                  ))}
                </div>
                {!closed && (
                  <button
                    type="button"
                    disabled={busy || !dirty}
                    onClick={() => void save()}
                  >
                    {busy ? "Đang lưu..." : "Lưu thay đổi"}
                  </button>
                )}
              </fieldset>
              {!closed && (
                <>
                  <div className="ops-dialog-actions">
                    {task.status === "IN_PROGRESS" && (
                      <button
                        type="button"
                        disabled={busy || !checklistReady}
                        onClick={() => void saveAndSubmit()}
                      >
                        Lưu & gửi kiểm tra
                      </button>
                    )}
                    {task.status === "REVIEW" && (
                      <>
                        <button
                          type="button"
                          disabled={busy || dirty}
                          onClick={() => void act("APPROVE")}
                        >
                          ✓ Kiểm tra đạt
                        </button>
                        <button
                          type="button"
                          className="ops-secondary"
                          disabled={busy || dirty}
                          onClick={() => void act("REOPEN")}
                        >
                          Yêu cầu làm lại
                        </button>
                      </>
                    )}
                    <button
                      type="button"
                      className="ops-danger"
                      disabled={busy || dirty}
                      onClick={() => void act("CANCEL")}
                    >
                      Hủy công việc
                    </button>
                  </div>
                  {dirty && (
                    <p className="ops-help">
                      {task.status === "IN_PROGRESS" ? "Bạn có thể lưu tiến độ hoặc dùng Lưu & gửi kiểm tra khi đủ checklist." : "Có thay đổi chưa lưu. Hãy lưu trước khi chuyển trạng thái."}
                    </p>
                  )}
                  {reasonAction && (
                    <div className="ops-reason">
                      <label>
                        Lý do {TASK_ACTIONS[reasonAction].toLocaleLowerCase("vi-VN")}
                        <textarea
                          rows={3}
                          maxLength={1000}
                          value={reason}
                          disabled={busy}
                          onChange={(event) => setReason(event.target.value)}
                        />
                      </label>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void act(reasonAction)}
                      >
                        Xác nhận
                      </button>
                      <button
                        type="button"
                        className="ops-text-button"
                        disabled={busy}
                        onClick={() => setReasonAction("")}
                      >
                        Bỏ qua
                      </button>
                    </div>
                  )}
                </>
              )}
              <dl className="ops-detail-times">
                <div>
                  <dt>Người tạo</dt>
                  <dd>{task.createdBy.fullName}</dd>
                </div>
                <div>
                  <dt>Bắt đầu</dt>
                  <dd>{taskDate(task.startedAt)}</dd>
                </div>
                <div>
                  <dt>Hoàn tất</dt>
                  <dd>{taskDate(task.completedAt)}</dd>
                </div>
                {task.completedBy && (
                  <div>
                    <dt>Kiểm tra đạt bởi</dt>
                    <dd>{task.completedBy.fullName}</dd>
                  </div>
                )}
              </dl>
              <section className="ops-history">
                <h3>Lịch sử xử lý</h3>
                <small>40 cập nhật gần nhất của công việc.</small>
                {detail.history.map((row) => (
                  <article key={row.id}>
                    <strong>{TASK_HISTORY_LABELS[row.action] ?? row.action}</strong>
                    <span>
                      {row.actor?.fullName ?? "Hệ thống"} · {taskDate(row.createdAt)}
                    </span>
                    {row.afterData?.note && <p>{String(row.afterData.note)}</p>}
                  </article>
                ))}
              </section>
            </div>
          )}
        </PopupDialog>
      )}
    </main>
  );
}