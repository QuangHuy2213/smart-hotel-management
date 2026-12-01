import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import type { AuthenticatedUser } from "../auth/interfaces/auth-user.interface.js";
import {
  BookingStatus,
  PartnerStatus,
  Prisma,
  RoomStatus,
  RoomTaskKind,
  RoomTaskPriority,
  RoomTaskStatus,
  UserRole,
  UserStatus,
} from "../generated/prisma/client.js";
import type { RoomTask } from "../generated/prisma/client.js";
import { RoomInventoryAccessService } from "../hotel-access/room-inventory-access.service.js";
import { PrismaService } from "../prisma/prisma.service.js";
import type {
  CreateRoomTaskDto,
  QueryRoomTasksDto,
  RoomTaskActionDto,
  UpdateRoomTaskDto,
} from "./room-operations.controller.js";

type Client = Prisma.TransactionClient;
export const ACTIVE_ROOM_TASKS: RoomTaskStatus[] = [
  RoomTaskStatus.OPEN,
  RoomTaskStatus.IN_PROGRESS,
  RoomTaskStatus.REVIEW,
];
const CHECKLISTS: Record<RoomTaskKind, [string, string][]> = {
  CLEANING: [
    ["TRASH", "Thu gom rác và đồ bỏ quên"],
    ["LINEN", "Thay hoặc kiểm tra chăn, ga, gối"],
    ["BATHROOM", "Vệ sinh phòng tắm và nhà vệ sinh"],
    ["SURFACES", "Lau bề mặt, sàn và kiểm tra mùi"],
    ["AMENITIES", "Bổ sung vật dụng và kiểm tra minibar"],
    ["SAFETY", "Kiểm tra điện, nước, khóa cửa"],
  ],
  MAINTENANCE: [
    ["DIAGNOSIS", "Xác định nguyên nhân sự cố"],
    ["REPAIR", "Hoàn thành sửa chữa hoặc thay thế"],
    ["SAFETY", "Kiểm tra an toàn sau sửa chữa"],
    ["FUNCTION", "Chạy thử và xác nhận hoạt động"],
  ],
};
function checklist(kind: RoomTaskKind) {
  return CHECKLISTS[kind].map(([key, label]) => ({ key, label, done: false }));
}
const userSelect = { id: true, fullName: true } satisfies Prisma.UserSelect;
const taskInclude = {
  room: {
    select: {
      id: true,
      roomNumber: true,
      status: true,
      isActive: true,
      floor: true,
      roomType: { select: { name: true } },
    },
  },
  createdBy: { select: userSelect },
  assignee: { select: userSelect },
  completedBy: { select: userSelect },
} satisfies Prisma.RoomTaskInclude;
function snapshot(task: RoomTask): Prisma.InputJsonObject {
  return JSON.parse(JSON.stringify(task)) as Prisma.InputJsonObject;
}
async function audit(
  tx: Client,
  actorId: string,
  action: string,
  task: RoomTask,
  before?: RoomTask,
  note = "",
) {
  await tx.auditLog.create({
    data: {
      actorId,
      entityType: "RoomTask",
      entityId: task.id,
      action,
      ...(before && { beforeData: snapshot(before) }),
      afterData: { ...snapshot(task), note },
    },
  });
}

/** Gọi trong chính transaction trả phòng, sau khi phòng đã chuyển CLEANING. */
export async function ensureCleaningTasks(
  tx: Client,
  actorId: string,
  hotelId: string,
  roomIds: string[],
  source: string,
) {
  for (const roomId of [...new Set(roomIds)].sort()) {
    const sourceKey = `${source}:${roomId}`;
    const existing = await tx.roomTask.findFirst({
      where: {
        OR: [
          { sourceKey },
          {
            roomId,
            hotelId,
            kind: RoomTaskKind.CLEANING,
            status: { in: ACTIVE_ROOM_TASKS },
          },
        ],
      },
    });
    if (existing) {
      if (ACTIVE_ROOM_TASKS.includes(existing.status) && !existing.blocksRoom) {
        const linked = await tx.roomTask.update({
          where: { id: existing.id },
          data: {
            blocksRoom: true,
            status: RoomTaskStatus.OPEN,
            checklist: checklist(RoomTaskKind.CLEANING),
            startedAt: null,
            submittedAt: null,
            revision: { increment: 1 },
          },
        });
        await audit(tx, actorId, "ROOM_TASK_LINKED", linked, existing);
      }
      continue;
    }
    const task = await tx.roomTask.create({
      data: {
        hotelId,
        roomId,
        kind: RoomTaskKind.CLEANING,
        title: source.startsWith("maintenance:")
          ? "Vệ sinh sau bảo trì"
          : source.startsWith("transfer:")
            ? "Dọn phòng sau khi khách chuyển phòng"
            : "Dọn phòng sau khi khách trả phòng",
        createdById: actorId,
        sourceKey,
        blocksRoom: true,
        checklist: checklist(RoomTaskKind.CLEANING),
      },
    });
    await audit(tx, actorId, "ROOM_TASK_AUTO_CREATED", task);
  }
}

@Injectable()
export class RoomOperationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: RoomInventoryAccessService,
  ) {}

  async options(actor: AuthenticatedUser, hotelId: string) {
    this.access.assertStaff(actor);
    return this.read(async (tx) => {
      const hotel = await this.access.hotel(actor, hotelId, tx);
      await this.access.assertOperate(actor, hotelId, tx);
      const rooms = await tx.room.findMany({
        where: { hotelId },
        take: 2001,
        orderBy: [{ floor: "asc" }, { roomNumber: "asc" }],
        select: {
          id: true,
          roomNumber: true,
          floor: true,
          status: true,
          isActive: true,
          roomType: { select: { name: true } },
          operationsTasks: {
            where: { status: { in: ACTIVE_ROOM_TASKS } },
            select: { id: true, kind: true, blocksRoom: true },
          },
        },
      });
      if (rooms.length > 2000)
        throw new BadRequestException("Khách sạn vượt giới hạn 2.000 phòng của bộ chọn");
      const assignments = await tx.hotelStaff.findMany({
        where: this.staffWhere(hotelId),
        select: { user: { select: userSelect } },
        orderBy: { user: { fullName: "asc" } },
      });
      return { hotel, rooms, staff: assignments.map((row) => row.user) };
    });
  }

  async list(actor: AuthenticatedUser, query: QueryRoomTasksDto) {
    this.access.assertStaff(actor);
    return this.read(async (tx) => {
      await this.access.assertOperate(actor, query.hotelId, tx);
      const search = query.search?.trim();
      const now = new Date();
      const where: Prisma.RoomTaskWhereInput = {
        hotelId: query.hotelId,
        ...(query.kind && { kind: query.kind }),
        ...(query.status && { status: query.status }),
        ...(query.priority && { priority: query.priority }),
        ...(query.assigneeId && { assigneeId: query.assigneeId }),
        ...(query.overdue === "true" && {
          dueAt: { lt: now },
          status: { in: ACTIVE_ROOM_TASKS },
          ...(query.status && { AND: [{ status: query.status }] }),
        }),
        ...(search && {
          OR: [
            { title: { contains: search, mode: "insensitive" } },
            { room: { is: { roomNumber: { contains: search, mode: "insensitive" } } } },
          ],
        }),
      };
      const data = await tx.roomTask.findMany({
        where,
        include: taskInclude,
        orderBy: [
          { priority: "desc" },
          { dueAt: { sort: "asc", nulls: "last" } },
          { createdAt: "desc" },
          { id: "asc" },
        ],
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      });
      const total = await tx.roomTask.count({ where });
      const grouped = await tx.roomTask.groupBy({
        by: ["status"],
        where: { hotelId: query.hotelId },
        _count: { _all: true },
      });
      const overdue = await tx.roomTask.count({
        where: {
          hotelId: query.hotelId,
          status: { in: ACTIVE_ROOM_TASKS },
          dueAt: { lt: now },
        },
      });
      const start = new Date(now.getTime() + 7 * 3600000).toISOString().slice(0, 10);
      const completedToday = await tx.roomTask.count({
        where: {
          hotelId: query.hotelId,
          status: RoomTaskStatus.COMPLETED,
          completedAt: { gte: new Date(`${start}T00:00:00+07:00`) },
        },
      });
      return {
        data,
        meta: {
          page: query.page,
          limit: query.limit,
          total,
          totalPages: Math.ceil(total / query.limit),
        },
        summary: {
          counts: Object.fromEntries(grouped.map((row) => [row.status, row._count._all])),
          overdue,
          completedToday,
        },
      };
    });
  }

  async detail(actor: AuthenticatedUser, id: string) {
    this.access.assertStaff(actor);
    return this.read(async (tx) => {
      const task = await this.scopedTask(actor, id, tx);
      const history = await tx.auditLog.findMany({
        where: { entityType: "RoomTask", entityId: id },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: 40,
        select: {
          id: true,
          action: true,
          afterData: true,
          createdAt: true,
          actor: { select: userSelect },
        },
      });
      return { task, history: history.map((row) => ({ ...row, id: row.id.toString() })) };
    });
  }

  async create(actor: AuthenticatedUser, dto: CreateRoomTaskDto) {
    this.access.assertStaff(actor);
    if (!dto.title || dto.title.trim().length < 2)
      throw new BadRequestException(
        "Tiêu đề cần ít nhất 2 ký tự sau khi bỏ khoảng trắng",
      );
    if (
      Object.entries(dto).some(
        ([key, value]) => value === null && !["assigneeId", "dueAt"].includes(key),
      )
    )
      throw new BadRequestException("Dữ liệu bắt buộc không được nhận null");
    const scope = await this.access.room(actor, dto.roomId);
    return this.write(async (tx) => {
      await this.access.assertOperate(actor, scope.hotelId, tx);
      await this.lockRoom(dto.roomId, tx);
      const room = await this.access.room(actor, dto.roomId, tx);
      if (
        await tx.roomTask.count({
          where: {
            roomId: room.id,
            kind: dto.kind,
            status: { in: ACTIVE_ROOM_TASKS },
          },
        })
      )
        throw new ConflictException("Phòng đã có công việc cùng loại chưa kết thúc");
      await this.assignee(dto.assigneeId, room.hotelId, tx);
      const blocksRoom = dto.blocksRoom ?? true;
      if (blocksRoom) {
        await this.assertVacant(room, tx);
        if (!room.isActive)
          throw new ConflictException(
            "Phòng đã ngừng hoạt động; hãy bỏ tùy chọn khóa phòng để ghi nhận sự cố",
          );
        const maintenance = await tx.roomTask.count({
          where: {
            roomId: room.id,
            kind: RoomTaskKind.MAINTENANCE,
            blocksRoom: true,
            status: { in: ACTIVE_ROOM_TASKS },
          },
        });
        if (
          dto.kind === RoomTaskKind.CLEANING &&
          (maintenance ||
            [RoomStatus.MAINTENANCE, RoomStatus.OUT_OF_SERVICE].includes(
              room.status as "MAINTENANCE" | "OUT_OF_SERVICE",
            ))
        )
          throw new ConflictException(
            "Hãy hoàn tất bảo trì và kiểm tra phòng trước khi tạo việc dọn có khóa phòng",
          );
        await tx.room.update({
          where: { id: room.id },
          data: {
            status:
              dto.kind === RoomTaskKind.MAINTENANCE
                ? RoomStatus.MAINTENANCE
                : RoomStatus.CLEANING,
          },
        });
      }
      const task = await tx.roomTask.create({
        data: {
          roomId: room.id,
          hotelId: room.hotelId,
          kind: dto.kind,
          priority: dto.priority ?? RoomTaskPriority.NORMAL,
          title: dto.title.trim(),
          description: dto.description?.trim() ?? "",
          blocksRoom,
          createdById: actor.id,
          assigneeId: dto.assigneeId ?? null,
          dueAt: this.date(dto.dueAt),
          checklist: checklist(dto.kind),
        },
        include: taskInclude,
      });
      await audit(tx, actor.id, "ROOM_TASK_CREATED", task);
      return { message: "Đã tạo công việc", task };
    });
  }

  async update(actor: AuthenticatedUser, id: string, dto: UpdateRoomTaskDto) {
    this.access.assertStaff(actor);
    if (
      Object.entries(dto).every(
        ([key, value]) => key === "revision" || value === undefined,
      )
    )
      throw new BadRequestException("Chưa có thông tin cần cập nhật");
    return this.write(async (tx) => {
      let task = await this.scopedTask(actor, id, tx);
      await this.lockRoom(task.roomId, tx);
      task = await this.scopedTask(actor, id, tx);
      this.assertRevision(task, dto.revision);
      if (!ACTIVE_ROOM_TASKS.includes(task.status))
        throw new ConflictException(
          "Công việc đã kết thúc; tạo công việc mới để tiếp tục",
        );
      await this.assignee(dto.assigneeId, task.hotelId, tx);
      let updatedChecklist: Prisma.InputJsonArray | undefined;
      if (dto.checklist !== undefined) {
        if (task.status !== RoomTaskStatus.IN_PROGRESS)
          throw new ConflictException("Chỉ đánh dấu checklist khi đang thực hiện");
        const keys = CHECKLISTS[task.kind].map(([key]) => key);
        if (
          dto.checklist.length !== keys.length ||
          new Set(dto.checklist.map((row) => row.key)).size !== keys.length ||
          keys.some((key) => !dto.checklist?.some((row) => row.key === key))
        )
          throw new BadRequestException("Checklist không khớp danh mục của công việc");
        updatedChecklist = CHECKLISTS[task.kind].map(([key, label]) => ({
          key,
          label,
          done: dto.checklist!.find((row) => row.key === key)!.done,
        }));
      }
      if (dto.title !== undefined && dto.title.trim().length < 2)
        throw new BadRequestException("Tiêu đề phải có ít nhất 2 ký tự");
      const next = await tx.roomTask.update({
        where: { id, revision: dto.revision },
        data: {
          revision: { increment: 1 },
          ...(dto.title !== undefined && { title: dto.title.trim() }),
          ...(dto.description !== undefined && { description: dto.description.trim() }),
          ...(dto.priority !== undefined && { priority: dto.priority }),
          ...(dto.assigneeId !== undefined && { assigneeId: dto.assigneeId }),
          ...(dto.dueAt !== undefined && { dueAt: this.date(dto.dueAt) }),
          ...(updatedChecklist !== undefined && { checklist: updatedChecklist }),
        },
        include: taskInclude,
      });
      await audit(tx, actor.id, "ROOM_TASK_UPDATED", next, task);
      return { message: "Đã cập nhật công việc", task: next };
    });
  }

  async action(actor: AuthenticatedUser, id: string, dto: RoomTaskActionDto) {
    this.access.assertStaff(actor);
    return this.write(async (tx) => {
      let task = await this.scopedTask(actor, id, tx);
      await this.lockRoom(task.roomId, tx);
      task = await this.scopedTask(actor, id, tx);
      this.assertRevision(task, dto.revision);
      const transitions: Record<RoomTaskActionDto["action"], RoomTaskStatus[]> = {
        START: [RoomTaskStatus.OPEN],
        SUBMIT: [RoomTaskStatus.IN_PROGRESS],
        APPROVE: [RoomTaskStatus.REVIEW],
        REOPEN: [RoomTaskStatus.REVIEW],
        CANCEL: ACTIVE_ROOM_TASKS,
      };
      if (!transitions[dto.action].includes(task.status))
        throw new ConflictException(
          "Trạng thái công việc đã thay đổi hoặc thao tác không hợp lệ",
        );
      if (["REOPEN", "CANCEL"].includes(dto.action) && (dto.note?.trim().length ?? 0) < 3)
        throw new BadRequestException("Nhập lý do ít nhất 3 ký tự");
      if (dto.action === "SUBMIT") {
        const items = Array.isArray(task.checklist) ? task.checklist : [];
        if (
          !items.length ||
          items.some(
            (item) =>
              !item ||
              typeof item !== "object" ||
              Array.isArray(item) ||
              item.done !== true,
          )
        )
          throw new ConflictException(
            "Hãy hoàn thành và lưu tất cả mục checklist trước khi gửi kiểm tra",
          );
      }
      const status = {
        START: RoomTaskStatus.IN_PROGRESS,
        SUBMIT: RoomTaskStatus.REVIEW,
        APPROVE: RoomTaskStatus.COMPLETED,
        REOPEN: RoomTaskStatus.IN_PROGRESS,
        CANCEL: RoomTaskStatus.CANCELLED,
      }[dto.action];
      const next = await tx.roomTask.update({
        where: { id, revision: dto.revision },
        data: {
          status,
          revision: { increment: 1 },
          ...(dto.action === "START" && { startedAt: new Date() }),
          ...(dto.action === "SUBMIT" && { submittedAt: new Date() }),
          ...(dto.action === "REOPEN" && { submittedAt: null }),
          ...(dto.action === "APPROVE" && {
            completedAt: new Date(),
            completedById: actor.id,
          }),
        },
      });
      let message = "Đã cập nhật tiến độ công việc";
      if (dto.action === "APPROVE" && task.blocksRoom) {
        const room = await this.access.room(actor, task.roomId, tx);
        await this.assertVacant(room, tx);
        const activeMaintenance = await tx.roomTask.count({
          where: {
            roomId: task.roomId,
            kind: RoomTaskKind.MAINTENANCE,
            blocksRoom: true,
            status: { in: ACTIVE_ROOM_TASKS },
          },
        });
        if (
          task.kind === RoomTaskKind.MAINTENANCE &&
          room.isActive &&
          room.status === RoomStatus.MAINTENANCE &&
          !activeMaintenance
        ) {
          await tx.room.update({
            where: { id: room.id },
            data: { status: RoomStatus.CLEANING },
          });
          await ensureCleaningTasks(
            tx,
            actor.id,
            room.hotelId,
            [room.id],
            `maintenance:${id}`,
          );
          message = "Đã nghiệm thu bảo trì; phòng chuyển chờ dọn và có công việc vệ sinh";
        } else if (
          task.kind === RoomTaskKind.CLEANING &&
          room.isActive &&
          room.status === RoomStatus.CLEANING &&
          !(await tx.roomTask.count({
            where: {
              roomId: room.id,
              blocksRoom: true,
              status: { in: ACTIVE_ROOM_TASKS },
            },
          }))
        ) {
          await tx.room.update({
            where: { id: room.id },
            data: { status: RoomStatus.AVAILABLE },
          });
          message = "Đã kiểm tra hoàn tất; phòng sẵn sàng nhận khách";
        } else {
          message =
            "Đã hoàn tất công việc; giữ trạng thái phòng do còn việc khác hoặc phòng không ở trạng thái được phép mở";
        }
      }
      if (dto.action === "CANCEL")
        message = "Đã hủy công việc; trạng thái phòng được giữ để lễ tân kiểm tra";
      await audit(tx, actor.id, `ROOM_TASK_${dto.action}`, next, task, dto.note?.trim());
      return {
        message,
        task: await tx.roomTask.findUniqueOrThrow({
          where: { id },
          include: taskInclude,
        }),
      };
    });
  }

  private async scopedTask(actor: AuthenticatedUser, id: string, tx: Client) {
    const ids = await this.access.readableIds(actor, tx);
    const task = await tx.roomTask.findFirst({
      where: { id, ...(ids !== null && { hotelId: { in: ids } }) },
      include: taskInclude,
    });
    if (!task)
      throw new NotFoundException("Không tìm thấy công việc trong phạm vi khách sạn");
    await this.access.assertOperate(actor, task.hotelId, tx);
    return task;
  }
  private staffWhere(hotelId: string): Prisma.HotelStaffWhereInput {
    return {
      hotelId,
      isActive: true,
      user: {
        is: {
          role: UserRole.STAFF,
          status: UserStatus.ACTIVE,
          partnerMemberships: {
            some: {
              isActive: true,
              partner: {
                is: { status: PartnerStatus.APPROVED, hotels: { some: { id: hotelId } } },
              },
            },
          },
        },
      },
      hotel: {
        is: {
          partner: {
            is: {
              status: PartnerStatus.APPROVED,
            },
          },
        },
      },
    };
  }
  private async assignee(id: string | null | undefined, hotelId: string, tx: Client) {
    if (!id) return;
    const assignment = await tx.hotelStaff.findFirst({
      where: {
        ...this.staffWhere(hotelId),
        userId: id,
        hotel: {
          is: {
            partner: {
              is: {
                status: PartnerStatus.APPROVED,
                members: { some: { userId: id, isActive: true } },
              },
            },
          },
        },
      },
      select: { id: true },
    });
    if (!assignment)
      throw new BadRequestException("Người được giao không còn quyền tại khách sạn này");
  }
  private async assertVacant(room: { id: string; status: RoomStatus }, tx: Client) {
    if (
      room.status === RoomStatus.OCCUPIED ||
      (await tx.bookingDetail.count({
        where: {
          roomId: room.id,
          booking: { status: BookingStatus.CHECKED_IN },
        },
      }))
    )
      throw new ConflictException(
        "Phòng đang có khách. Chỉ ghi nhận công việc không khóa phòng hoặc xử lý chuyển/trả phòng trước",
      );
  }
  private assertRevision(task: RoomTask, revision: number) {
    if (task.revision !== revision)
      throw new ConflictException(
        "Công việc vừa được cập nhật. Mở lại chi tiết để lấy dữ liệu mới",
      );
  }
  private date(value: string | null | undefined) {
    if (!value) return null;
    const result = new Date(value);
    if (Number.isNaN(result.getTime()))
      throw new BadRequestException("Hạn hoàn thành không hợp lệ");
    return result;
  }
  private lockRoom(id: string, tx: Client) {
    return tx.$queryRaw`SELECT id FROM rooms WHERE id = ${id}::uuid FOR UPDATE`;
  }
  private read<T>(action: (tx: Client) => Promise<T>) {
    return this.prisma.$transaction(action, {
      isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
      timeout: 15000,
    });
  }
  private async write<T>(action: (tx: Client) => Promise<T>): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      try {
        return await this.prisma.$transaction(action, {
          isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
          maxWait: 10000,
          timeout: 20000,
        });
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError) {
          if (error.code === "P2034" && attempt < 2) continue;
          if (["P2002", "P2025", "P2034"].includes(error.code))
            throw new ConflictException(
              "Công việc hoặc trạng thái phòng vừa thay đổi. Hãy tải lại",
            );
        }
        throw error;
      }
    }
  }
}