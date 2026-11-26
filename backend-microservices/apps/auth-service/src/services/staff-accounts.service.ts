import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from "@nestjs/common";
import { hash } from "bcryptjs";
import { randomBytes, randomUUID } from "node:crypto";
import { IdentityRegistry } from "../integrations/identity-registry.service";
import { residenceRequest } from "../integrations/residence.client";
import { AuthMailService } from "./auth-mail.service";
import type {
  CreateStaffAccountDto,
  UpdateStaffAccountDto,
} from "../dto/staff-account.dto";

type Directory = {
  buildings: Array<{ id: string; code: string; name: string }>;
  assignments: Array<{
    id: string;
    userId: string;
    buildingId: string;
    isActive: boolean;
    startDate: string;
    endDate: string | null;
    createdAt: string;
  }>;
};
@Injectable()
export class StaffAccountsService {
  constructor(
    private readonly registry: IdentityRegistry,
    private readonly mail: AuthMailService,
  ) {}
  private async directory() {
    return residenceRequest<Directory>("staff-directory",{});
  }
  async findAll() {
    const [users, directory] = await Promise.all([
      this.registry.staffDirectory(),
      this.directory(),
    ]);
    return {
      items: users.map((user) => ({
        id: user.id,
        email: user.email,
        fullName: user.fullName,
        status: user.status,
        mustChangePassword: user.mustChangePassword,
        roles: user.roles,
        buildings: directory.assignments
          .filter((a) => a.userId === user.id)
          .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
          .map((a) => {
            const building = directory.buildings.find(
              (b) => b.id === a.buildingId,
            );
            if (!building)
              throw new ServiceUnavailableException(
                "Không tìm thấy tòa nhà của phân công nhân viên.",
              );
            return {
              assignmentId: a.id,
              id: building.id,
              code: building.code,
              name: building.name,
              isActive: a.isActive,
              startDate: a.startDate,
              endDate: a.endDate,
            };
          }),
      })),
    };
  }
  private async findOne(id: string) {
    const item = (await this.findAll()).items.find((item) => item.id === id);
    if (!item) throw new NotFoundException("Không tìm thấy nhân viên.");
    return item;
  }
  private temporaryPassword() {
    return `Hm!${randomBytes(7).toString("base64url")}`;
  }
  private async invitation(
    email: string,
    name: string,
    password: string,
    roleName: string,
  ) {
    let emailDelivered = false;
    try {
      emailDelivered = await this.mail.sendStaffInvitation(
        email,
        name,
        password,
        roleName,
      );
    } catch {}
    return {
      emailDelivered,
      ...(!emailDelivered && process.env.NODE_ENV !== "production"
        ? { developmentTemporaryPassword: password }
        : {}),
    };
  }
  async create(dto: CreateStaffAccountDto, adminId: string) {
    const directory = await this.directory();
    const buildingIds = [...new Set(dto.buildingIds ?? [])];
    if (
      buildingIds.some(
        (id) => !directory.buildings.some((building) => building.id === id),
      )
    )
      throw new NotFoundException("Có tòa nhà được chọn không tồn tại.");
    const role = (await this.registry.staffRoles()).find(
      (role) => role.code === dto.role,
    );
    if (!role?.record.is_active)
      throw new ConflictException("Vai trò nhân viên chưa được kích hoạt.");
    const password = this.temporaryPassword();
    const provisionId = randomUUID();
    let created: { id: string; email: string };
    try {
      created = await this.registry.register({
        id: provisionId,
        email: dto.email.trim().toLowerCase(),
        fullName: dto.fullName.trim(),
        passwordHash: await hash(password, 12),
        roleId: role.id,
        mustChangePassword: true,
      });
    } catch (error) {
      // register may have committed locally before losing the projection ACK.
      // Do not use a command that first requires the unavailable Integration.
      await this.registry.abortStaffProvision(provisionId);
      throw error;
    }
    if (buildingIds.length) {
      try {
        await residenceRequest('provision-assignments',{
          operationId:provisionId,userId:created.id,buildingIds,assignedById:adminId,
        });
      } catch {
        await this.registry.abortStaffProvision(created.id);
        throw new ServiceUnavailableException(
          "Phân công chưa hoàn tất; tài khoản mới đã bị vô hiệu hóa.",
        );
      }
    }
    return {
      item: await this.findOne(created.id),
      invitation: await this.invitation(
        created.email,
        dto.fullName,
        password,
        role.record.name ?? role.code,
      ),
    };
  }
  async update(id: string, dto: UpdateStaffAccountDto) {
    if (!dto.fullName && !dto.role)
      throw new BadRequestException("Không có thông tin nào để cập nhật.");
    await this.registry.mutateStaff(id, dto);
    return this.findOne(id);
  }
  async status(id: string, status: string) {
    await this.registry.mutateStaff(id, { status });
    return this.findOne(id);
  }
  async resetPassword(id: string) {
    const staff = await this.findOne(id);
    const password = this.temporaryPassword();
    await this.registry.mutateStaff(id, {
      passwordHash: await hash(password, 12),
    });
    return {
      success: true,
      ...(await this.invitation(
        staff.email,
        staff.fullName,
        password,
        staff.roles[0] ?? "Nhân viên",
      )),
    };
  }
}
