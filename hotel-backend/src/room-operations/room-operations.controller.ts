import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from "@nestjs/common";
import { Type } from "class-transformer";
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsEnum,
  IsISO8601,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
  ValidateNested,
} from "class-validator";
import { CurrentUser } from "../auth/decorators/current-user.decorator.js";
import { Roles } from "../auth/decorators/roles.decorator.js";
import { JwtAuthGuard } from "../auth/guards/jwt-auth.guard.js";
import { RolesGuard } from "../auth/guards/roles.guard.js";
import type { AuthenticatedUser } from "../auth/interfaces/auth-user.interface.js";
import {
  RoomTaskKind,
  RoomTaskPriority,
  RoomTaskStatus,
  UserRole,
} from "../generated/prisma/client.js";
import { RoomOperationsService } from "./room-operations.service.js";

export class TaskHotelDto {
  @IsUUID("4") hotelId!: string;
}

export class QueryRoomTasksDto extends TaskHotelDto {
  @IsOptional() @IsEnum(RoomTaskKind) kind?: RoomTaskKind;
  @IsOptional() @IsEnum(RoomTaskStatus) status?: RoomTaskStatus;
  @IsOptional() @IsEnum(RoomTaskPriority) priority?: RoomTaskPriority;
  @IsOptional() @IsUUID("4") assigneeId?: string;
  @IsOptional() @IsIn(["true", "false"]) overdue?: string;
  @IsOptional() @IsString() @MaxLength(100) search?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100000) page = 1;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) limit = 12;
}

export class CreateRoomTaskDto {
  @IsUUID("4") roomId!: string;
  @IsEnum(RoomTaskKind) kind!: RoomTaskKind;
  @IsString() @MinLength(2) @MaxLength(180) @Matches(/\S/) title!: string;
  @IsOptional() @IsString() @MaxLength(2000) description?: string;
  @IsOptional() @IsEnum(RoomTaskPriority) priority: RoomTaskPriority =
    RoomTaskPriority.NORMAL;
  @IsOptional() @IsBoolean() blocksRoom = true;
  @IsOptional() @IsUUID("4") assigneeId?: string | null;
  @IsOptional() @IsISO8601({ strict: true }) dueAt?: string | null;
}

export class TaskChecklistDto {
  @IsString() @MaxLength(50) key!: string;
  @IsBoolean() done!: boolean;
}

export class UpdateRoomTaskDto {
  @IsInt() @Min(0) revision!: number;
  @ValidateIf((_object, value) => value !== undefined)
  @IsString()
  @MinLength(2)
  @MaxLength(180)
  @Matches(/\S/)
  title?: string;
  @ValidateIf((_object, value) => value !== undefined)
  @IsString()
  @MaxLength(2000)
  description?: string;
  @ValidateIf((_object, value) => value !== undefined)
  @IsEnum(RoomTaskPriority)
  priority?: RoomTaskPriority;
  @IsOptional() @IsUUID("4") assigneeId?: string | null;
  @IsOptional() @IsISO8601({ strict: true }) dueAt?: string | null;
  @ValidateIf((_object, value) => value !== undefined)
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(20)
  @ValidateNested({ each: true })
  @Type(() => TaskChecklistDto)
  checklist?: TaskChecklistDto[];
}

export class RoomTaskActionDto {
  @IsInt() @Min(0) revision!: number;
  @IsIn(["START", "SUBMIT", "APPROVE", "REOPEN", "CANCEL"])
  action!: "START" | "SUBMIT" | "APPROVE" | "REOPEN" | "CANCEL";
  @IsOptional() @IsString() @MaxLength(1000) note?: string;
}

@Controller("management/room-operations")
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.STAFF)
export class RoomOperationsController {
  constructor(private readonly service: RoomOperationsService) {}

  @Get("options")
  options(@CurrentUser() actor: AuthenticatedUser, @Query() query: TaskHotelDto) {
    return this.service.options(actor, query.hotelId);
  }
  @Get()
  list(@CurrentUser() actor: AuthenticatedUser, @Query() query: QueryRoomTasksDto) {
    return this.service.list(actor, query);
  }
  @Post()
  create(@CurrentUser() actor: AuthenticatedUser, @Body() dto: CreateRoomTaskDto) {
    return this.service.create(actor, dto);
  }
  @Get(":id")
  detail(
    @CurrentUser() actor: AuthenticatedUser,
    @Param("id", new ParseUUIDPipe({ version: "4" })) id: string,
  ) {
    return this.service.detail(actor, id);
  }
  @Patch(":id")
  update(
    @CurrentUser() actor: AuthenticatedUser,
    @Param("id", new ParseUUIDPipe({ version: "4" })) id: string,
    @Body() dto: UpdateRoomTaskDto,
  ) {
    return this.service.update(actor, id, dto);
  }
  @Post(":id/actions")
  action(
    @CurrentUser() actor: AuthenticatedUser,
    @Param("id", new ParseUUIDPipe({ version: "4" })) id: string,
    @Body() dto: RoomTaskActionDto,
  ) {
    return this.service.action(actor, id, dto);
  }
}