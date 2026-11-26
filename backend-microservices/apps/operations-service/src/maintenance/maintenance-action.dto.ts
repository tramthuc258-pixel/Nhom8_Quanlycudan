import { Transform } from "class-transformer";
import { IsIn, IsOptional, IsString, IsUUID, MaxLength } from "class-validator";
import { STATUSES } from "./maintenance.types";
import type { MaintenanceStatus } from "./maintenance.types";

export class AssignMaintenanceDto {
  @IsUUID()
  assigneeId!: string;
}

class NoteDto {
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === "string" ? value.trim() : value,
  )
  @IsString()
  @MaxLength(2000)
  note?: string;
}

export class UpdateMaintenanceStatusDto extends NoteDto {
  @IsIn(STATUSES)
  status!: MaintenanceStatus;
}

export class RespondMaintenanceDto extends NoteDto {
  @IsIn(["CONFIRM", "REOPEN"])
  decision!: "CONFIRM" | "REOPEN";
}
