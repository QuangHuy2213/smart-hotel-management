import http from "../../api/http";
import { assertStaffAccess } from "../../admin/services/management-access";

export type TaskKind = "CLEANING" | "MAINTENANCE";
export type TaskStatus = "OPEN" | "IN_PROGRESS" | "REVIEW" | "COMPLETED" | "CANCELLED";
export type TaskPriority = "LOW" | "NORMAL" | "HIGH" | "URGENT";
export type TaskAction = "START" | "COMPLETE" | "CANCEL";
export interface StaffOption {
  id: string;
  fullName: string;
}
export interface TaskRoom {
  id: string;
  roomNumber: string;
  floor: number | null;
  status: string;
  isActive: boolean;
  roomType: { name: string };
}
export interface RoomTask {
  id: string;
  hotelId: string;
  roomId: string;
  kind: TaskKind;
  status: TaskStatus;
  priority: TaskPriority;
  title: string;
  description: string;
  blocksRoom: boolean;
  sourceKey?: string | null;
  checklist: { key: string; label: string; done: boolean }[];
  assigneeId: string | null;
  dueAt: string | null;
  startedAt: string | null;
  submittedAt: string | null;
  completedAt: string | null;
  createdAt: string;
  revision: number;
  room: TaskRoom;
  createdBy: StaffOption;
  assignee: StaffOption | null;
  completedBy: StaffOption | null;
}
export interface TaskOptions {
  hotel: { id: string; name: string };
  rooms: (TaskRoom & {
    operationsTasks: { id: string; kind: TaskKind; blocksRoom: boolean }[];
  })[];
  staff: StaffOption[];
}
export interface TaskHistory {
  id: string;
  action: string;
  createdAt: string;
  actor: StaffOption | null;
  afterData: { note?: string; [key: string]: unknown } | null;
}
export interface TaskDetail {
  task: RoomTask;
  history: TaskHistory[];
}
export interface TaskList {
  data: RoomTask[];
  meta: { page: number; limit: number; total: number; totalPages: number };
  summary: {
    counts: Partial<Record<TaskStatus, number>>;
    overdue: number;
    completedToday: number;
  };
}
export interface TaskQuery {
  hotelId: string;
  page: number;
  limit: number;
  kind?: TaskKind;
  status?: TaskStatus;
  priority?: TaskPriority;
  assigneeId?: string;
  overdue?: "true";
  search?: string;
}
export interface CreateTask {
  roomId: string;
  kind: TaskKind;
  title: string;
  description: string;
  priority: TaskPriority;
  blocksRoom: boolean;
  assigneeId: string | null;
  dueAt: string | null;
}
export interface UpdateTask {
  revision: number;
  title: string;
  description: string;
  priority: TaskPriority;
  assigneeId: string | null;
  dueAt: string | null;
}
const base = "/management/room-operations";
export async function getTaskOptions(hotelId: string, signal?: AbortSignal) {
  return (await http.get<TaskOptions>(`${base}/options`, { params: { hotelId }, signal }))
    .data;
}
export async function getRoomTasks(query: TaskQuery, signal?: AbortSignal) {
  return (await http.get<TaskList>(base, { params: query, signal })).data;
}
export async function getRoomTask(id: string, signal?: AbortSignal) {
  return (await http.get<TaskDetail>(`${base}/${encodeURIComponent(id)}`, { signal }))
    .data;
}
export async function createRoomTask(values: CreateTask) {
  assertStaffAccess();
  return (await http.post<{ message: string; task: RoomTask }>(base, values)).data;
}
export async function updateRoomTask(id: string, values: UpdateTask) {
  assertStaffAccess();
  return (
    await http.patch<{ message: string; task: RoomTask }>(
      `${base}/${encodeURIComponent(id)}`,
      values,
    )
  ).data;
}
export async function actOnRoomTask(
  id: string,
  revision: number,
  action: TaskAction,
  note = "",
) {
  assertStaffAccess();
  return (
    await http.post<{ message: string; task: RoomTask }>(
      `${base}/${encodeURIComponent(id)}/actions`,
      { revision, action, note },
    )
  ).data;
}
export const TASK_KINDS: Record<TaskKind, string> = {
  CLEANING: "Buồng phòng",
  MAINTENANCE: "Bảo trì",
};
export const TASK_STATUSES: Record<TaskStatus, string> = {
  OPEN: "Chờ xử lý",
  IN_PROGRESS: "Đang thực hiện",
  REVIEW: "Chờ hoàn tất",
  COMPLETED: "Hoàn tất",
  CANCELLED: "Đã hủy",
};
export const TASK_PRIORITIES: Record<TaskPriority, string> = {
  LOW: "Thấp",
  NORMAL: "Bình thường",
  HIGH: "Cao",
  URGENT: "Khẩn cấp",
};
export const TASK_ACTIONS: Record<TaskAction, string> = {
  START: "Bắt đầu",
  COMPLETE: "Hoàn thành",
  CANCEL: "Hủy công việc",
};
export const TASK_HISTORY_LABELS: Record<string, string> = {
  ROOM_TASK_CREATED: "Tạo công việc",
  ROOM_TASK_DELETED: "Xóa công việc đã hủy",
  ROOM_TASK_SUBMIT: "Gửi kiểm tra (cũ)",
  ROOM_TASK_APPROVE: "Hoàn thành (cũ)",
  ROOM_TASK_REOPEN: "Mở lại (cũ)",
  ROOM_TASK_AUTO_CREATED: "Tự động tạo việc dọn",
  ROOM_TASK_UPDATED: "Cập nhật nội dung / giao việc",
  ROOM_TASK_LINKED: "Chuyển việc dọn sang khóa phòng sau trả phòng",
  ...Object.fromEntries(
    Object.entries(TASK_ACTIONS).map(([key, label]) => [`ROOM_TASK_${key}`, label]),
  ),
};
export function taskDate(value: string | null) {
  return value
    ? new Date(value).toLocaleString("vi-VN", {
        timeZone: "Asia/Ho_Chi_Minh",
        hour: "2-digit",
        minute: "2-digit",
        day: "2-digit",
        month: "2-digit",
        year: "numeric",
      })
    : "Chưa đặt";
}
export function overdue(task: RoomTask) {
  return Boolean(
    task.dueAt &&
      !["COMPLETED", "CANCELLED"].includes(task.status) &&
      new Date(task.dueAt).getTime() < Date.now(),
  );
}
export function dateInput(value: string | null) {
  if (!value) return "";
  const date = new Date(value);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 16);
}
export async function deleteRoomTask(id: string) {
  assertStaffAccess();
  return (await http.delete<{ message: string }>(`/management/room-operations/${encodeURIComponent(id)}`)).data;
}
