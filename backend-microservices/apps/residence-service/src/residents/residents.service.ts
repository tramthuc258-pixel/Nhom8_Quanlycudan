import {businessDate} from '../../../../libs/common/src/business-date';
import {currentMembership} from './current-membership';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  ApartmentStatus,
  HouseholdMemberStatus,
  MembershipStatus,
  MembershipType,
  NotificationType,
  ResidenceVerificationStatus,
  RoleCode,
  UserStatus,
} from '../generated/prisma/client';
import type { AuthenticatedUser } from '../auth/auth.types';
import { ResidenceUnitOfWork } from '../database/residence-unit-of-work';
import { PeopleService } from '../people/people.service';
import { NotificationsService } from '../notifications/notifications.service';
import { BuildingAccessService } from '../building-access/building-access.service';
import type { CreateHouseholdMemberDto } from './dto/create-household-member.dto';
import type { CreateMembershipDto } from './dto/create-membership.dto';
import type { CreateResidenceVerificationDto } from './dto/create-residence-verification.dto';
import type { ReviewResidenceVerificationDto } from './dto/review-residence-verification.dto';

const staffRoles = new Set<RoleCode>([RoleCode.ADMIN, RoleCode.MANAGEMENT]);

@Injectable()
export class ResidentsService {
  constructor(
    private readonly work: ResidenceUnitOfWork,
    private readonly people: PeopleService,
    private readonly notificationsService: NotificationsService,
    private readonly buildingAccess: BuildingAccessService,
  ) {}

  private get prisma() { return this.work.client; }

  async findResidents(currentUser: AuthenticatedUser): Promise<object> {
    if(currentUser.roles.includes(RoleCode.ADMIN)) {
      const residents=await this.people.lookup({status:'ACTIVE',roleCodes:['RESIDENT']});
      return {items:residents.map(({id,fullName,email,phone})=>({id,fullName,email,phone:phone??''})).sort((a,b)=>a.fullName.localeCompare(b.fullName))};
    }
    const scopedStaff=this.hasResidentDirectoryAccess(currentUser);
    const apartmentIds=scopedStaff?[]:await this.accessibleApartmentIds(currentUser.id);
    const buildingIds=scopedStaff?await this.buildingAccess.accessibleStaffBuildingIds(currentUser):[];
    const memberships=await this.prisma.apartmentMembership.findMany({where:{status:MembershipStatus.ACTIVE,
      ...(scopedStaff?{apartment:{buildingId:{in:buildingIds??[]}}}:{apartmentId:{in:apartmentIds}})},select:{userId:true}});
    const ids=[...new Set([...memberships.map(m=>m.userId),...(scopedStaff?[]:[currentUser.id])])];
    const residents=ids.length?await this.people.lookup({ids,status:'ACTIVE',roleCodes:['RESIDENT']}):[];
    return {items:residents.filter(u=>u.status==='ACTIVE'&&!u.deleted).map(({id,fullName,email,phone})=>({id,fullName,email,phone:phone??''})).sort((a,b)=>a.fullName.localeCompare(b.fullName))};
  }

  async findMemberships(currentUser: AuthenticatedUser): Promise<object> {
    const hasStaffAccess = this.hasResidentDirectoryAccess(currentUser);
    const apartmentIds = hasStaffAccess
      ? []
      : await this.accessibleApartmentIds(currentUser.id);
    const staffBuildingIds = hasStaffAccess
      ? await this.buildingAccess.accessibleStaffBuildingIds(currentUser)
      : [];
    const memberships = await this.prisma.apartmentMembership.findMany({
      where: {
        type: { in: [MembershipType.OWNER, MembershipType.TENANT] },
        ...(!hasStaffAccess
          ? {
              OR: [
                { userId: currentUser.id },
                {
                  apartmentId: { in: apartmentIds },
                  status: MembershipStatus.ACTIVE,
                },
              ],
            }
          : staffBuildingIds === null
            ? {}
            : { apartment: { buildingId: { in: staffBuildingIds } } }),
      },
      orderBy: [{ status: 'asc' }, { startDate: 'desc' }],
    });
    return {
      items: memberships.map((item) => this.toMembershipResponse(item)),
    };
  }

  async createMembership(
    dto: CreateMembershipDto,
    currentUser: AuthenticatedUser,
  ): Promise<object> {
    await this.buildingAccess.assertApartmentAccess(
      currentUser,
      dto.apartmentId,
    );
    const startDate = new Date(dto.startDate);
    const endDate = dto.endDate ? new Date(dto.endDate) : null;
    if (endDate && endDate < startDate) {
      throw new BadRequestException('Ngày kết thúc phải sau ngày bắt đầu.');
    }

    return this.work.transaction(async (transaction) => {
      const apartment = await transaction.apartment.findUnique({
        where: { id: dto.apartmentId, deletedAt:null },
        select: { id: true, status: true },
      });
      if (!apartment) throw new NotFoundException('Không tìm thấy căn hộ.');

      const resident = (await this.people.lookup(dto.residentId?{ids:[dto.residentId]}:{emails:[dto.email]}))[0];
      if (!resident || resident.deleted || resident.status !== UserStatus.ACTIVE) {
        throw new NotFoundException(
          'Cư dân chưa có tài khoản hoạt động. Hãy yêu cầu cư dân đăng ký trước.',
        );
      }
      if (resident.email.toLowerCase() !== dto.email) {
        throw new BadRequestException(
          'Email không khớp với tài khoản cư dân đã chọn.',
        );
      }

      const duplicated = await transaction.apartmentMembership.findFirst({
        where: {
          apartmentId: dto.apartmentId,
          userId: resident.id,
          status: MembershipStatus.ACTIVE,
        },
        select: { id: true },
      });
      if (duplicated) {
        throw new ConflictException(
          `${resident.fullName} đã có quan hệ đang hiệu lực với căn hộ.`,
        );
      }

      if (
        dto.type === MembershipType.OWNER ||
        dto.type === MembershipType.TENANT
      ) {
        const activeRepresentative =
          await transaction.apartmentMembership.findFirst({
            where: {
              apartmentId: dto.apartmentId,
              type: dto.type,
              status: MembershipStatus.ACTIVE,
            },
            select: { id: true },
          });
        if (activeRepresentative) {
          throw new ConflictException(
            dto.type === MembershipType.OWNER
              ? 'Căn hộ đã có một chủ sở hữu đang hiệu lực.'
              : 'Căn hộ đã có một người thuê đại diện đang hiệu lực.',
          );
        }
      }

      await this.work.event({kind:'auth.ensure-resident',userId:resident.id});

      if (!resident.phone) {
        await this.work.event({kind:'auth.profile-effects',userId:resident.id,fillPhone:dto.phone});
      }

      const membership = await transaction.apartmentMembership.create({
        data: {
          apartmentId: dto.apartmentId,
          userId: resident.id,
          type: dto.type,
          startDate,
          endDate,
          isPrimary: true,
        },
      });
      if (apartment.status === ApartmentStatus.VACANT) {
        await transaction.apartment.update({
          where: { id: apartment.id },
          data: { status: ApartmentStatus.OCCUPIED },
        });
      }
      return this.toMembershipResponse(membership);
    });
  }

  async endMembership(
    id: string,
    currentUser: AuthenticatedUser,
  ): Promise<object> {
    const scopedMembership = await this.prisma.apartmentMembership.findUnique({
      where: { id },
      select: { apartmentId: true },
    });
    if (!scopedMembership)
      throw new NotFoundException('Không tìm thấy quan hệ cư trú.');
    await this.buildingAccess.assertApartmentAccess(
      currentUser,
      scopedMembership.apartmentId,
    );
    return this.work.transaction(async (transaction) => {
      const membership = await transaction.apartmentMembership.findUnique({
        where: { id },
      });
      if (!membership) {
        throw new NotFoundException('Không tìm thấy quan hệ cư trú.');
      }
      if (membership.status === MembershipStatus.ENDED) {
        return this.toMembershipResponse(membership);
      }

      const today = businessDate();
      const ended = await transaction.apartmentMembership.update({
        where: { id },
        data: {
          status: MembershipStatus.ENDED,
          endDate: membership.endDate ?? today,
        },
      });
      const remaining = await transaction.apartmentMembership.count({
        where: {
          apartmentId: membership.apartmentId,
          status: MembershipStatus.ACTIVE,
        },
      });
      if (remaining === 0) {
        await transaction.apartment.updateMany({
          where: {
            id: membership.apartmentId,
            status: ApartmentStatus.OCCUPIED,
          },
          data: { status: ApartmentStatus.VACANT },
        });
      }
      return this.toMembershipResponse(ended);
    });
  }

  async findHouseholdMembers(currentUser: AuthenticatedUser): Promise<object> {
    const hasStaffAccess = this.hasStaffAccess(currentUser);
    const apartmentIds = hasStaffAccess
      ? null
      : await this.accessibleApartmentIds(currentUser.id);
    const staffBuildingIds = hasStaffAccess
      ? await this.buildingAccess.accessibleStaffBuildingIds(currentUser)
      : [];
    const members = await this.prisma.householdMember.findMany({
      where: hasStaffAccess
        ? staffBuildingIds === null
          ? undefined
          : { apartment: { buildingId: { in: staffBuildingIds } } }
        : {
            apartmentId: { in: apartmentIds ?? [] },
            createdById: currentUser.id,
          },
      orderBy: [{ status: 'asc' }, { fullName: 'asc' }],
    });
    return {
      items: members.map((item) => this.toHouseholdMemberResponse(item)),
    };
  }

  async createHouseholdMember(
    dto: CreateHouseholdMemberDto,
    currentUser: AuthenticatedUser,
  ): Promise<object> {
    await this.assertApartmentAccess(dto.apartmentId, currentUser);
    await this.assertCanManagePersonalHousehold(dto.apartmentId, currentUser);
    const startDate = new Date(dto.startDate);
    const dateOfBirth = dto.dateOfBirth ? new Date(dto.dateOfBirth) : null;
    if (dateOfBirth && dateOfBirth > new Date()) {
      throw new BadRequestException('Ngày sinh không được ở trong tương lai.');
    }

    const duplicated = await this.prisma.householdMember.findFirst({
      where: {
        apartmentId: dto.apartmentId,
        status: HouseholdMemberStatus.ACTIVE,
        fullName: { equals: dto.fullName, mode: 'insensitive' },
        dateOfBirth,
      },
      select: { id: true },
    });
    if (duplicated) {
      throw new ConflictException(
        'Thành viên này đã có trong danh sách cư trú của căn hộ.',
      );
    }

    const member = await this.prisma.householdMember.create({
      data: {
        apartmentId: dto.apartmentId,
        createdById: currentUser.id,
        fullName: dto.fullName,
        dateOfBirth,
        phone: dto.phone?.trim() || null,
        relationship: dto.relationship,
        startDate,
      },
    });
    return this.toHouseholdMemberResponse(member);
  }

  async endHouseholdMember(
    id: string,
    currentUser: AuthenticatedUser,
  ): Promise<object> {
    const member = await this.prisma.householdMember.findUnique({
      where: { id },
    });
    if (!member)
      throw new NotFoundException('Không tìm thấy thành viên trong hộ.');
    await this.assertApartmentAccess(member.apartmentId, currentUser);
    await this.assertCanManagePersonalHousehold(
      member.apartmentId,
      currentUser,
    );
    if (
      !this.hasStaffAccess(currentUser) &&
      member.createdById !== currentUser.id
    ) {
      throw new ForbiddenException(
        'Bạn chỉ được cập nhật thành viên do chính mình khai báo.',
      );
    }
    if (member.status === HouseholdMemberStatus.ENDED) {
      return this.toHouseholdMemberResponse(member);
    }
    const today = businessDate();
    const ended = await this.prisma.householdMember.update({
      where: { id },
      data: { status: HouseholdMemberStatus.ENDED, endDate: today },
    });
    return this.toHouseholdMemberResponse(ended);
  }

  async getMyResidenceVerification(
    currentUser: AuthenticatedUser,
  ): Promise<object> {
    const membership = await this.prisma.apartmentMembership.findFirst({
      where: {
        userId: currentUser.id,
        ...currentMembership(),
        type: { in: [MembershipType.OWNER, MembershipType.TENANT] },
      },
      orderBy: { startDate: 'desc' },
      include: {
        apartment: {
          include: {
            building: true,
            memberships: {
              where: {
                ...currentMembership(),
                type: { in: [MembershipType.OWNER, MembershipType.TENANT] },
              },
              select: { type: true },
            },
          },
        },
      },
    });
    if (membership) {
      return {
        state: 'approved',
        membership: {
          ...this.toMembershipResponse(membership),
          apartment: {
            id: membership.apartment.id,
            code: membership.apartment.code,
            buildingName: membership.apartment.building.name,
          },
          privacy: {
            hasVerifiedOwner: membership.apartment.memberships.some(
              (item) => item.type === MembershipType.OWNER,
            ),
            hasActiveTenant: membership.apartment.memberships.some(
              (item) => item.type === MembershipType.TENANT,
            ),
          },
        },
      };
    }

    const request = await this.prisma.residenceVerificationRequest.findFirst({
      where: { userId: currentUser.id },
      orderBy: { createdAt: 'desc' },
      include: { apartment: { include: { building: true } } },
    });
    if (!request) return { state: 'notSubmitted', request: null };
    return {
      state: request.status.toLowerCase(),
      request: this.toVerificationResponse((await this.people.verifications([request]))[0]),
    };
  }

  async findResidenceVerificationApartments(): Promise<object> {
    const apartments = await this.prisma.apartment.findMany({
      where:{deletedAt:null},
      include: { building: true },
      orderBy: [{ building: { name: 'asc' } }, { code: 'asc' }],
    });
    return {
      items: apartments.map((apartment) => ({
        id: apartment.id,
        code: apartment.code,
        buildingName: apartment.building.name,
        floor: apartment.floor,
        area: Number(apartment.area),
        bedrooms: apartment.bedrooms,
        status:
          apartment.status === ApartmentStatus.UNDER_MAINTENANCE
            ? 'underMaintenance'
            : apartment.status.toLowerCase(),
      })),
    };
  }

  async createResidenceVerification(
    dto: CreateResidenceVerificationDto,
    currentUser: AuthenticatedUser,
  ): Promise<object> {
    const startDate = new Date(dto.startDate);
    const result = await this.work.transaction(async (transaction) => {
      const [apartment, activeMembership, pendingRequest] = await Promise.all([
        transaction.apartment.findUnique({
          where: { id: dto.apartmentId },
          include: { building: true },
        }),
        transaction.apartmentMembership.findFirst({
          where: {
            userId: currentUser.id,
            status: MembershipStatus.ACTIVE,
          },
          select: { id: true },
        }),
        transaction.residenceVerificationRequest.findFirst({
          where: {
            userId: currentUser.id,
            status: ResidenceVerificationStatus.PENDING,
          },
          select: { id: true },
        }),
      ]);
      if (!apartment) throw new NotFoundException('Không tìm thấy căn hộ.');
      if (activeMembership) {
        throw new ConflictException(
          'Tài khoản đã được xác minh với một căn hộ đang hiệu lực.',
        );
      }
      if (pendingRequest) {
        throw new ConflictException(
          'Bạn đã có một yêu cầu đang chờ ban quản lý xét duyệt.',
        );
      }
      const occupiedSlot = await transaction.apartmentMembership.findFirst({
        where: {
          apartmentId: dto.apartmentId,
          type: dto.type,
          status: MembershipStatus.ACTIVE,
        },
        select: { id: true },
      });
      if (occupiedSlot) {
        throw new ConflictException(
          dto.type === MembershipType.OWNER
            ? 'Căn hộ đã có tài khoản chủ sở hữu đang hiệu lực.'
            : 'Căn hộ đã có tài khoản người thuê đang hiệu lực.',
        );
      }
      await this.work.event({kind:'auth.profile-effects',userId:currentUser.id,setPhone:dto.contactPhone.trim()});
      return transaction.residenceVerificationRequest.create({
        data: {
          userId: currentUser.id,
          apartmentId: dto.apartmentId,
          type: dto.type,
          startDate,
          note: dto.note?.trim() || null,
        },
        include: {
          apartment: { include: { building: true } },
        },
      });
    });

    await this.notificationsService.notifyRolesInBuilding(
      [RoleCode.ADMIN, RoleCode.MANAGEMENT],
      result.apartment.buildingId,
      {
        title: 'Có yêu cầu xác minh cư dân mới',
        message: `${currentUser.fullName} vừa gửi yêu cầu xác minh căn hộ ${result.apartment.code}.`,
        type: NotificationType.SYSTEM,
        referenceType: 'residence_verification',
        referenceId: result.id,
      },
    );
    return this.toVerificationResponse((await this.people.verifications([result]))[0]);
  }

  async findResidenceVerifications(
    currentUser: AuthenticatedUser,
  ): Promise<object> {
    const buildingIds =
      await this.buildingAccess.accessibleStaffBuildingIds(currentUser);
    const items = await this.prisma.residenceVerificationRequest.findMany({
      where:
        buildingIds === null
          ? undefined
          : { apartment: { buildingId: { in: buildingIds } } },
      orderBy: [{ status: 'desc' }, { createdAt: 'desc' }],
      include: {
        apartment: {
          include: {
            building: true,
            memberships: {
              where: { status: MembershipStatus.ACTIVE },
            },
          },
        },
      },
    });
    const enriched=await this.people.verifications(items);
    return {items:enriched.map(item=>this.toVerificationResponse(item))};
  }

  async approveResidenceVerification(
    id: string,
    dto: ReviewResidenceVerificationDto,
    currentUser: AuthenticatedUser,
  ): Promise<object> {
    if (!dto.verificationBasis?.trim()) {
      throw new BadRequestException('Vui lòng chọn căn cứ xác minh.');
    }
    const scopedRequest =
      await this.prisma.residenceVerificationRequest.findUnique({
        where: { id },
        select: { apartmentId: true },
      });
    if (!scopedRequest)
      throw new NotFoundException('Không tìm thấy yêu cầu xác minh.');
    await this.buildingAccess.assertApartmentAccess(
      currentUser,
      scopedRequest.apartmentId,
    );
    const verificationBasis = dto.verificationBasis.trim();
    const result = await this.work.transaction(async (transaction) => {
      const request = await transaction.residenceVerificationRequest.findUnique(
        {
          where: { id },
          include: { apartment: { include: { building: true } } },
        },
      );
      if (!request)
        throw new NotFoundException('Không tìm thấy yêu cầu xác minh.');
      if (request.status !== ResidenceVerificationStatus.PENDING) {
        throw new ConflictException('Yêu cầu này đã được xử lý trước đó.');
      }
      const [resident]=await this.people.lookup({ids:[request.userId]});
      if(!resident||resident.deleted||resident.status!=='ACTIVE')throw new ConflictException('Tài khoản cư dân không còn hoạt động.');
      const [existingForUser, occupiedSlot] = await Promise.all([
        transaction.apartmentMembership.findFirst({
          where: { userId: request.userId, status: MembershipStatus.ACTIVE },
          select: { id: true },
        }),
        transaction.apartmentMembership.findFirst({
          where: {
            apartmentId: request.apartmentId,
            type: request.type,
            status: MembershipStatus.ACTIVE,
          },
          select: { id: true },
        }),
      ]);
      if (existingForUser) {
        throw new ConflictException(
          'Tài khoản này đã được liên kết với căn hộ khác.',
        );
      }
      if (occupiedSlot) {
        throw new ConflictException(
          request.type === MembershipType.OWNER
            ? 'Căn hộ đã có một chủ sở hữu đang hiệu lực.'
            : 'Căn hộ đã có một người thuê đại diện đang hiệu lực.',
        );
      }

      await this.work.event({kind:'auth.ensure-resident',userId:request.userId});
      await transaction.apartmentMembership.create({
        data: {
          apartmentId: request.apartmentId,
          userId: request.userId,
          type: request.type,
          startDate: request.startDate,
          isPrimary: true,
        },
      });
      if (request.apartment.status === ApartmentStatus.VACANT) {
        await transaction.apartment.update({
          where: { id: request.apartmentId },
          data: { status: ApartmentStatus.OCCUPIED },
        });
      }
      return transaction.residenceVerificationRequest.update({
        where: { id },
        data: {
          status: ResidenceVerificationStatus.APPROVED,
          verificationBasis,
          reviewNote: dto.reviewNote?.trim() || null,
          reviewedById: currentUser.id,
          reviewedAt: new Date(),
        },
        include: { apartment: { include: { building: true } } },
      });
    });
    await this.notificationsService.notifyUser(result.userId, {
      title: 'Yêu cầu cư dân đã được duyệt',
      message: `Tài khoản của bạn đã được liên kết với căn hộ ${result.apartment.code}.`,
      type: NotificationType.SYSTEM,
      referenceType: 'residence_verification',
      referenceId: result.id,
    });
    return this.toVerificationResponse((await this.people.verifications([result]))[0]);
  }

  async rejectResidenceVerification(
    id: string,
    dto: ReviewResidenceVerificationDto,
    currentUser: AuthenticatedUser,
  ): Promise<object> {
    if (!dto.reviewNote?.trim()) {
      throw new BadRequestException('Vui lòng nhập lý do từ chối.');
    }
    const current = await this.prisma.residenceVerificationRequest.findUnique({
      where: { id },
      include: { apartment: { include: { building: true } } },
    });
    if (!current)
      throw new NotFoundException('Không tìm thấy yêu cầu xác minh.');
    await this.buildingAccess.assertApartmentAccess(
      currentUser,
      current.apartmentId,
    );
    if (current.status !== ResidenceVerificationStatus.PENDING) {
      throw new ConflictException('Yêu cầu này đã được xử lý trước đó.');
    }
    const result = await this.prisma.residenceVerificationRequest.update({
      where: { id },
      data: {
        status: ResidenceVerificationStatus.REJECTED,
        reviewNote: dto.reviewNote.trim(),
        reviewedById: currentUser.id,
        reviewedAt: new Date(),
      },
      include: { apartment: { include: { building: true } } },
    });
    await this.notificationsService.notifyUser(result.userId, {
      title: 'Yêu cầu cư dân cần bổ sung',
      message: dto.reviewNote.trim(),
      type: NotificationType.SYSTEM,
      referenceType: 'residence_verification',
      referenceId: result.id,
    });
    return this.toVerificationResponse((await this.people.verifications([result]))[0]);
  }

  private hasStaffAccess(user: AuthenticatedUser): boolean {
    return user.roles.some((role) => staffRoles.has(role));
  }

  private hasResidentDirectoryAccess(user: AuthenticatedUser): boolean {
    return this.hasStaffAccess(user) || user.roles.includes(RoleCode.ACCOUNTANT);
  }



  private async accessibleApartmentIds(userId: string): Promise<string[]> {
    const memberships = await this.prisma.apartmentMembership.findMany({
      where: {
        userId,
        status: MembershipStatus.ACTIVE,
        type: { in: [MembershipType.OWNER, MembershipType.TENANT] },
      },
      select: { apartmentId: true },
    });
    return memberships.map((item) => item.apartmentId);
  }



  private async assertApartmentAccess(
    apartmentId: string,
    currentUser: AuthenticatedUser,
  ): Promise<void> {
    const apartment = await this.prisma.apartment.findUnique({
      where: { id: apartmentId },
      select: { id: true },
    });
    if (!apartment) throw new NotFoundException('Không tìm thấy căn hộ.');
    if (this.hasStaffAccess(currentUser)) {
      await this.buildingAccess.assertApartmentAccess(currentUser, apartmentId);
      return;
    }
    const allowed = await this.prisma.apartmentMembership.findFirst({
      where: {
        apartmentId,
        userId: currentUser.id,
        ...currentMembership(),
        type: { in: [MembershipType.OWNER, MembershipType.TENANT] },
      },
      select: { id: true },
    });
    if (!allowed) {
      throw new ForbiddenException(
        'Bạn không có quyền quản lý thành viên của căn hộ này.',
      );
    }
  }

  private async assertCanManagePersonalHousehold(
    apartmentId: string,
    currentUser: AuthenticatedUser,
  ): Promise<void> {
    if (this.hasStaffAccess(currentUser)) return;
    const membership = await this.prisma.apartmentMembership.findFirst({
      where: {
        apartmentId,
        userId: currentUser.id,
        ...currentMembership(),
      },
      select: { type: true },
    });
    if (membership?.type !== MembershipType.OWNER) return;
    const activeTenant = await this.prisma.apartmentMembership.findFirst({
      where: {
        apartmentId,
        userId: { not: currentUser.id },
        type: MembershipType.TENANT,
        ...currentMembership(),
      },
      select: { id: true },
    });
    if (activeTenant) {
      throw new ForbiddenException(
        'Căn hộ đang có người thuê. Thành viên sinh sống do tài khoản người thuê khai báo.',
      );
    }
  }

  private toMembershipResponse(membership: {
    id: string;
    apartmentId: string;
    userId: string;
    type: MembershipType;
    status: MembershipStatus;
    isPrimary: boolean;
    startDate: Date;
    endDate: Date | null;
  }): object {
    return {
      id: membership.id,
      apartmentId: membership.apartmentId,
      residentId: membership.userId,
      type: membership.type.toLowerCase(),
      status: membership.status.toLowerCase(),
      isPrimary: membership.isPrimary,
      startDate: membership.startDate,
      endDate: membership.endDate,
    };
  }

  private toHouseholdMemberResponse(member: {
    id: string;
    apartmentId: string;
    createdById: string;
    fullName: string;
    dateOfBirth: Date | null;
    phone: string | null;
    relationship: string;
    startDate: Date;
    endDate: Date | null;
    status: HouseholdMemberStatus;
  }): object {
    return {
      id: member.id,
      apartmentId: member.apartmentId,
      createdById: member.createdById,
      fullName: member.fullName,
      dateOfBirth: member.dateOfBirth,
      phone: member.phone ?? '',
      relationship: member.relationship,
      startDate: member.startDate,
      endDate: member.endDate,
      status: member.status.toLowerCase(),
    };
  }

  private toVerificationResponse(request: any): object {
    return {
      id: request.id,
      userId: request.userId,
      apartmentId: request.apartmentId,
      type: request.type.toLowerCase(),
      status: request.status.toLowerCase(),
      startDate: request.startDate,
      verificationBasis: request.verificationBasis,
      note: request.note,
      reviewNote: request.reviewNote,
      reviewedById: request.reviewedById,
      reviewedAt: request.reviewedAt,
      createdAt: request.createdAt,
      updatedAt: request.updatedAt,
      user: request.user
        ? {
            id: request.user.id,
            fullName: request.user.fullName,
            email: request.user.email,
            phone: request.user.phone ?? '',
          }
        : undefined,
      reviewedBy: request.reviewedBy
        ? { id: request.reviewedBy.id, fullName: request.reviewedBy.fullName }
        : undefined,
      apartment: request.apartment
        ? {
            id: request.apartment.id,
            code: request.apartment.code,
            buildingName: request.apartment.building?.name ?? '',
            activeRepresentatives: request.apartment.memberships?.map(
              (membership: any) => ({
                type: membership.type.toLowerCase(),
                userId: membership.userId,
                fullName: membership.user?.fullName ?? '',
                email: membership.user?.email ?? '',
              }),
            ),
          }
        : undefined,
    };
  }
}
