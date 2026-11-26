import { DirectoryClient } from '../../../../libs/common/src/directory-client';
import { randomUUID } from "node:crypto";
import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import type { AuthenticatedUser } from "../auth/auth.types";
import { PrismaService } from "../database/prisma.service";
import {
  FeeCalculationType,
  InvoiceStatus,
  NotificationType,
  PaymentMethod,
  PaymentStatus,
  Prisma,
  RoleCode,
} from "../generated/prisma/client";
import { BillingNotifications } from "./billing-notifications.service";
import type { CreateInvoiceDto } from "../dto/create-invoice.dto";
import type { SubmitPaymentDto } from "../dto/submit-payment.dto";
import type { RejectPaymentDto } from "../dto/reject-payment.dto";
import { BuildingAccessService } from "../auth/building-access.service";

const invoiceInclude = {
 items:{include:{feeType:true},orderBy:[{createdAt:'asc'},{id:'asc'}]},
 payments:{orderBy:[{createdAt:'desc'},{id:'desc'}]},
} satisfies Prisma.InvoiceInclude;
type RawInvoice = Prisma.InvoiceGetPayload<{include:typeof invoiceInclude}>;
type InvoiceWithDetails = Omit<RawInvoice,'items'|'payments'> & {apartment:{id:string;code:string;buildingId:string};createdBy:{fullName:string}|null;publishedBy:{fullName:string}|null;items:(RawInvoice['items'][number]&{serviceRequest:{id:string;code:string}|null})[];payments:(RawInvoice['payments'][number]&{confirmedBy:{fullName:string}|null})[]};
interface BillableRequest {id:string;code:string;apartmentId:string;requestedById:string;quantity:number;unitPrice:number;completedAt:string;serviceName:string}
@Injectable()
export class InvoicesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: BillingNotifications,
    private readonly buildingAccess: BuildingAccessService,
    private readonly directory: DirectoryClient,
  ) {}

  paymentOptions(): object {
    const bankName = process.env.BANK_TRANSFER_BANK_NAME?.trim() ?? "";
    const bankId = process.env.BANK_TRANSFER_BANK_ID?.trim() ?? "";
    const accountNumber =
      process.env.BANK_TRANSFER_ACCOUNT_NUMBER?.trim() ?? "";
    const accountName = process.env.BANK_TRANSFER_ACCOUNT_NAME?.trim() ?? "";
    const branch = process.env.BANK_TRANSFER_BRANCH?.trim() || null;
    const qrImageUrl = process.env.BANK_TRANSFER_QR_URL?.trim() || null;
    const transferContentPrefix =
      process.env.BANK_TRANSFER_CONTENT_PREFIX?.trim() || "HOMIE";
    return {
      bankTransfer: {
        enabled: Boolean(bankName && accountNumber && accountName),
        bankName,
        bankId,
        accountNumber,
        accountName,
        branch,
        qrImageUrl,
        transferContentPrefix,
      },
      vnpay: {
        enabled: Boolean(
          process.env.VNPAY_TMN_CODE?.trim() &&
          process.env.VNPAY_HASH_SECRET?.trim(),
        ),
      },
    };
  }

  async findAll(user: AuthenticatedUser): Promise<object> {
    const invoices = await this.prisma.invoice.findMany({
      where: await this.invoiceWhere(user),
      include: invoiceInclude,
      orderBy: [{ billingMonth: "desc" }, { issuedAt: "desc" }],
    });
    return { items: (await this.hydrate(invoices)).map((invoice) => this.response(invoice)) };
  }

  async findFeeTypes(): Promise<object> {
    const items = await this.prisma.feeType.findMany({
      where: { isActive: true },
      orderBy: { name: "asc" },
    });
    return {
      items: items.map((item) => ({
        id: item.id,
        code: item.code,
        name: item.name,
        description: item.description,
        calculationType: item.calculationType.toLowerCase(),
        defaultUnitPrice: item.defaultUnitPrice.toNumber(),
      })),
    };
  }

  async findDetail(id: string, user: AuthenticatedUser): Promise<object> {
    const invoice = await this.prisma.invoice.findFirst({
      where: { id, ...(await this.invoiceWhere(user)) },
      include: invoiceInclude,
    });
    if (!invoice) throw new NotFoundException("Không tìm thấy hóa đơn.");
    return this.response((await this.hydrate([invoice]))[0]);
  }

  async findUnbilledServices(user: AuthenticatedUser): Promise<object> {
    const buildingIds =
      await this.buildingAccess.accessibleStaffBuildingIds(user);
    const requests = await this.billable({buildingIds:buildingIds ?? undefined});
    const linked=await this.prisma.invoiceItem.findMany({where:{activeServiceRequestId:{in:requests.map(r=>r.id)}},select:{activeServiceRequestId:true}});
    const used=new Set(linked.map(x=>x.activeServiceRequestId));
    return {items:requests.filter(r=>!used.has(r.id))};
  }

  async create(
    user: AuthenticatedUser,
    dto: CreateInvoiceDto,
  ): Promise<object> {
    await this.buildingAccess.assertApartmentAccess(user, dto.apartmentId);
    const apartment=(await this.directory.apartments({ids:[dto.apartmentId]}))[0];
    if(!apartment)throw new NotFoundException('Không tìm thấy căn hộ.');
    const memberships=(await this.directory.memberships({apartmentIds:[dto.apartmentId]})).filter(m=>m.status==='ACTIVE');
    memberships.sort((a,b)=>Number(b.isPrimary)-Number(a.isPrimary)||String(b.startDate).localeCompare(String(a.startDate)));
    const payerMembership=memberships.find(m=>m.type==='TENANT')??memberships.find(m=>m.type==='OWNER');
    if (!payerMembership) {
      throw new ConflictException(
        "Căn hộ chưa có chủ sở hữu hoặc người thuê đang hiệu lực để nhận hóa đơn.",
      );
    }
    const payerResidentId = payerMembership.userId;
    if (dto.payerResidentId !== payerResidentId) {
      throw new ConflictException(
        "Người thanh toán phải là người thuê đang hiệu lực; nếu không có người thuê thì là chủ sở hữu.",
      );
    }

    const billingDate = new Date(dto.billingMonth);
    const billingMonth = new Date(
      Date.UTC(billingDate.getUTCFullYear(), billingDate.getUTCMonth(), 1),
    );
    const feeTypeIds = dto.items
      .map((item) => item.feeTypeId)
      .filter((id): id is string => Boolean(id));
    if (feeTypeIds.length !== dto.items.length) {
      throw new ConflictException('Chọn khoản phí trong danh mục đang áp dụng; không nhập khoản thu ngoài danh mục.');
    }
    if (new Set(feeTypeIds).size !== feeTypeIds.length) {
      throw new ConflictException('Mỗi loại phí chỉ được chọn một lần trên hóa đơn.');
    }
    const serviceRequestIds = dto.serviceRequestIds ?? [];
    if (!feeTypeIds.length && !serviceRequestIds.length) {
      throw new ConflictException('Hóa đơn phải có ít nhất một khoản phí hoặc dịch vụ đã hoàn tất.');
    }
    if (new Set(serviceRequestIds).size !== serviceRequestIds.length) {
      throw new ConflictException("Một đơn dịch vụ chỉ được chọn một lần.");
    }
    const nextBillingMonth = new Date(
      Date.UTC(
        billingMonth.getUTCFullYear(),
        billingMonth.getUTCMonth() + 1,
        1,
        -7,
      ),
    );
    const serviceRequests=serviceRequestIds.length?(await this.billable({ids:serviceRequestIds,apartmentIds:[dto.apartmentId]})).filter(r=>r.requestedById===payerResidentId&&new Date(r.completedAt)<nextBillingMonth):[];
    if (serviceRequests.length !== serviceRequestIds.length) {
      throw new ConflictException(
        "Đơn dịch vụ phải hoàn thành, chưa được tính phí, thuộc đúng căn hộ và người thanh toán trong kỳ.",
      );
    }
    const serviceItems = serviceRequests.map((request) => ({
      id: randomUUID(),
      name: `${request.serviceName} · ${request.code}`,
      quantity: Number(request.quantity),
      unitPrice: Number(request.unitPrice),
      amount: new Prisma.Decimal(request.quantity).mul(request.unitPrice).toDecimalPlaces(0).toNumber(),
      requestId: request.id,
      requestCode:request.code,
    }));
    const now = new Date();
    const code = `HD-${billingMonth.getUTCFullYear()}${String(
      billingMonth.getUTCMonth() + 1,
    ).padStart(2, "0")}-${randomUUID().slice(0, 6).toUpperCase()}`;

    try {
      const invoice = await this.prisma.$transaction(async (tx) => {
        if (feeTypeIds.length) {
          await tx.$queryRaw(Prisma.sql`SELECT id FROM fee_types WHERE id IN (${Prisma.join(feeTypeIds.map(id => Prisma.sql`${id}::uuid`))}) ORDER BY id FOR SHARE`);
        }
        const fees = await tx.feeType.findMany({ where: { id: { in: feeTypeIds }, isActive: true } });
        if (fees.length !== feeTypeIds.length) {
          throw new ConflictException('Một hoặc nhiều loại phí không tồn tại hoặc đã ngừng sử dụng. Tải lại danh mục trước khi lập hóa đơn.');
        }
        const byId = new Map(fees.map(fee => [fee.id, fee]));
        const normalizedItems = dto.items.map(item => {
          const fee = byId.get(item.feeTypeId!)!;
          if (!fee.defaultUnitPrice.equals(item.unitPrice)) {
            throw new ConflictException('Đơn giá đã thay đổi. Tải lại danh mục và kiểm tra tổng tiền trước khi lập hóa đơn.');
          }
          const quantity = fee.calculationType === FeeCalculationType.FIXED ? 1
            : fee.calculationType === FeeCalculationType.BY_AREA ? Number(apartment.area) : item.quantity;
          const unitPrice = fee.defaultUnitPrice.toNumber();
          return { feeTypeId: fee.id, name: fee.name, quantity, unitPrice,
            amount: new Prisma.Decimal(quantity).mul(unitPrice).toDecimalPlaces(0).toNumber() };
        });
        const totalAmount = [...normalizedItems, ...serviceItems].reduce((sum, item) => sum + item.amount, 0);
        if (!Number.isSafeInteger(totalAmount) || totalAmount <= 0 || totalAmount > 9999999999999) {
          throw new ConflictException('Tổng tiền hóa đơn phải lớn hơn 0 và nằm trong giới hạn lưu trữ.');
        }
        const created = await tx.invoice.create({
          data: {
            code,
            apartmentId: dto.apartmentId,
            payerId: payerResidentId,
            createdById: user.id,
            publishedById: dto.publish ? user.id : null,
            billingMonth,
            issuedAt: now,
            publishedAt: dto.publish ? now : null,
            dueDate: new Date(dto.dueDate),
            status: dto.publish ? InvoiceStatus.UNPAID : InvoiceStatus.DRAFT,
            totalAmount,
            items: {
              create: [
                ...normalizedItems,
                ...serviceItems.map(({ requestId, requestCode, ...item }) => ({...item,serviceRequestId:requestId,activeServiceRequestId:requestId,serviceRequestCode:requestCode})),
              ],
            },
          },
          include: invoiceInclude,
        });
        if (dto.publish) {
          await this.notifications.notifyUser(
            payerResidentId,
            {
              title: "Hóa đơn mới đã được phát hành",
              message: `Hóa đơn ${created.code} có tổng tiền ${totalAmount.toLocaleString("vi-VN")} đồng.`,
              type: NotificationType.INVOICE,
              referenceType: "invoice",
              referenceId: created.id,
            },
            tx,
          );
        }
        return created;
      });
      return this.response(await this.findInvoice(invoice.id));
    } catch (error: unknown) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2002"
      ) {
        throw new ConflictException(
          "Căn hộ đã có hóa đơn trong kỳ hoặc đơn dịch vụ vừa được tính phí. Hãy tải lại danh sách.",
        );
      }
      throw error;
    }
  }

  async publish(id: string, user: AuthenticatedUser): Promise<object> {
    const current = await this.findInvoice(id);
    await this.buildingAccess.assertApartmentAccess(user, current.apartmentId);
    if (current.status !== InvoiceStatus.DRAFT) {
      throw new ConflictException(
        "Chỉ có thể phát hành hóa đơn đang ở trạng thái bản nháp.",
      );
    }
    const updated = await this.prisma.$transaction(async (tx) => {
      const now = new Date();
      const result = await tx.invoice.updateMany({
        where: { id, status: InvoiceStatus.DRAFT },
        data: {
          status: InvoiceStatus.UNPAID,
          issuedAt: now,
          publishedAt: now,
          publishedById: user.id,
        },
      });
      if (result.count !== 1) {
        throw new ConflictException(
          "Hóa đơn vừa thay đổi. Hãy tải lại danh sách.",
        );
      }
      const published = await tx.invoice.findUniqueOrThrow({
        where: { id },
        include: invoiceInclude,
      });
      await this.notifications.notifyUser(
        published.payerId,
        {
          title: "Hóa đơn mới đã được phát hành",
          message: `Hóa đơn ${published.code} đã được phát hành và đang chờ thanh toán.`,
          type: NotificationType.INVOICE,
          referenceType: "invoice",
          referenceId: published.id,
        },
        tx,
      );
      return published;
    });
    return this.response(await this.findInvoice(updated.id));
  }

  async submitPayment(
    id: string,
    actor: AuthenticatedUser,
    dto: SubmitPaymentDto,
  ): Promise<object> {
    const current = await this.findInvoice(id);
    if (current.payerId !== actor.id) {
      throw new ForbiddenException(
        "Chỉ người chịu trách nhiệm thanh toán mới có thể gửi xác nhận.",
      );
    }
    if (current.status === InvoiceStatus.DRAFT) {
      throw new ConflictException(
        "Hóa đơn phải được phát hành trước khi thanh toán.",
      );
    }
    if (current.status === InvoiceStatus.PAID) {
      throw new ConflictException("Hóa đơn đã được thanh toán trước đó.");
    }
    if (current.status === InvoiceStatus.CANCELLED) {
      throw new ConflictException("Không thể thanh toán hóa đơn đã hủy.");
    }
    if (
      current.payments.some((item) => item.status === PaymentStatus.PENDING)
    ) {
      throw new ConflictException(
        "Biên lai đã được gửi và đang chờ kế toán xác nhận.",
      );
    }

    const storageBaseUrl = process.env.SUPABASE_URL?.replace(/\/$/, "");
    if (
      !storageBaseUrl ||
      !dto.proofUrl.startsWith(`${storageBaseUrl}/storage/v1/`)
    ) {
      throw new ConflictException(
        "Biên lai phải được tải lên Supabase Storage của Homie.",
      );
    }

    const submissionCode =
      `CK-${current.code}-${randomUUID().slice(0, 8)}`.toUpperCase();
    try {
      await this.prisma.$transaction(async (tx) => {
        await tx.payment.create({
          data: {
            invoiceId: id,
            recordedById: actor.id,
            amount: current.totalAmount,
            method: PaymentMethod.BANK_TRANSFER,
            status: PaymentStatus.PENDING,
            transactionCode: submissionCode,
            proofUrl: dto.proofUrl,
            note: "Cư dân đã tải biên lai, chờ kế toán đối chiếu.",
            paidAt: null,
          },
        });
        await this.notifications.notifyRolesInBuilding(
          [RoleCode.ADMIN, RoleCode.ACCOUNTANT],
          current.apartment.buildingId,
          {
            title: "Có giao dịch hóa đơn chờ xác nhận",
            message: `${current.code} · căn ${current.apartment.code} đã gửi biên lai chuyển khoản.`,
            type: NotificationType.INVOICE,
            referenceType: "invoice",
            referenceId: current.id,
          },
          [actor.id],
          tx,
        );
      });
    } catch (error: unknown) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2002"
      ) {
        throw new ConflictException("Mã hồ sơ thanh toán đã được sử dụng.");
      }
      throw error;
    }
    return this.response(await this.findInvoice(id));
  }

  async confirmPayment(id: string, actor: AuthenticatedUser): Promise<object> {
    const current = await this.findInvoice(id);
    await this.buildingAccess.assertApartmentAccess(actor, current.apartmentId);
    const payment = current.payments.find(
      (item) =>
        item.status === PaymentStatus.PENDING &&
        item.method === PaymentMethod.BANK_TRANSFER &&
        Boolean(item.proofUrl),
    );
    if (!payment) {
      throw new ConflictException(
        "Không có biên lai chuyển khoản chờ đối soát.",
      );
    }
    if (current.status === InvoiceStatus.PAID) {
      throw new ConflictException("Hóa đơn đã được thanh toán trước đó.");
    }
    const now = new Date();
    await this.prisma.$transaction(async (tx) => {
      await tx.payment.update({
        where: { id: payment.id },
        data: {
          status: PaymentStatus.CONFIRMED,
          paidAt: now,
          confirmedAt: now,
          confirmedById: actor.id,
        },
      });
      await tx.invoice.update({
        where: { id },
        data: { status: InvoiceStatus.PAID, paidAt: now },
      });
      await this.notifications.notifyUser(
        current.payerId,
        {
          title: "Thanh toán hóa đơn đã được xác nhận",
          message: `Kế toán đã xác nhận giao dịch cho hóa đơn ${current.code}.`,
          type: NotificationType.INVOICE,
          referenceType: "invoice",
          referenceId: current.id,
        },
        tx,
      );
    });
    return this.response(await this.findInvoice(id));
  }

  async rejectPayment(
    id: string,
    actor: AuthenticatedUser,
    dto: RejectPaymentDto,
  ): Promise<object> {
    const current = await this.findInvoice(id);
    await this.buildingAccess.assertApartmentAccess(actor, current.apartmentId);
    const payment = current.payments.find(
      (item) =>
        item.status === PaymentStatus.PENDING &&
        item.method === PaymentMethod.BANK_TRANSFER &&
        Boolean(item.proofUrl),
    );
    if (!payment) {
      throw new ConflictException(
        "Không có biên lai chuyển khoản chờ đối soát.",
      );
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.payment.update({
        where: { id: payment.id },
        data: {
          status: PaymentStatus.CANCELLED,
          confirmedAt: new Date(),
          confirmedById: actor.id,
          note: dto.note,
        },
      });
      await this.notifications.notifyUser(
        current.payerId,
        {
          title: "Giao dịch cần được kiểm tra lại",
          message: `Hóa đơn ${current.code}: ${dto.note}`,
          type: NotificationType.INVOICE,
          referenceType: "invoice",
          referenceId: current.id,
        },
        tx,
      );
    });
    return this.response(await this.findInvoice(id));
  }

  async cancel(id: string, user: AuthenticatedUser): Promise<object> {
    const current = await this.findInvoice(id);
    await this.buildingAccess.assertApartmentAccess(user, current.apartmentId);
    if (current.status === InvoiceStatus.PAID) {
      throw new ConflictException("Không thể hủy hóa đơn đã thanh toán.");
    }
    if (current.status === InvoiceStatus.CANCELLED) {
      throw new ConflictException("Hóa đơn đã được hủy trước đó.");
    }
    if (
      current.payments.some(
        (payment) =>
          payment.method === PaymentMethod.VNPAY &&
          payment.status === PaymentStatus.PENDING,
      )
    ) {
      throw new ConflictException(
        "Hãy đợi VNPAY trả kết quả trước khi hủy hóa đơn.",
      );
    }
    const updated = await this.prisma.$transaction(async (tx) => {
      const cancelled = await tx.invoice.update({
        where: { id },
        data: { status: InvoiceStatus.CANCELLED, paidAt: null },
        include: invoiceInclude,
      });
      await tx.payment.updateMany({
        where: { invoiceId: id, status: PaymentStatus.PENDING },
        data: { status: PaymentStatus.CANCELLED },
      });
      await tx.invoiceItem.updateMany({where:{invoiceId:id},data:{activeServiceRequestId:null}});
      await this.notifications.notifyUser(
        cancelled.payerId,
        {
          title: "Hóa đơn đã được hủy",
          message: `Hóa đơn ${cancelled.code} đã được bộ phận kế toán hủy.`,
          type: NotificationType.INVOICE,
          referenceType: "invoice",
          referenceId: cancelled.id,
        },
        tx,
      );
      return cancelled;
    });
    return this.response(await this.findInvoice(updated.id));
  }

  private async findInvoice(id: string): Promise<InvoiceWithDetails> {
    const invoice = await this.prisma.invoice.findUnique({
      where: { id },
      include: invoiceInclude,
    });
    if (!invoice) throw new NotFoundException("Không tìm thấy hóa đơn.");
    return (await this.hydrate([invoice]))[0];
  }

  private async billable(filter:object):Promise<BillableRequest[]> {
    return (await this.directory.post<{items:BillableRequest[]}>('operations','/api/internal/operations/billing-candidates',filter)).items;
  }
  private async hydrate(invoices:RawInvoice[]):Promise<InvoiceWithDetails[]> {
    if(!invoices.length)return [];
    const userIds=[...new Set(invoices.flatMap(i=>[i.createdById,i.publishedById,...i.payments.map(p=>p.confirmedById)]).filter((id):id is string=>!!id))];
    const [users,apartments]=await Promise.all([this.directory.users(userIds),this.directory.apartments({ids:[...new Set(invoices.map(i=>i.apartmentId))],includeDeleted:true} as any)]);
    const byUser=new Map(users.map(u=>[u.id,u]));const byApartment=new Map(apartments.map(a=>[a.id,a]));
    return invoices.map(i=>({...i,apartment:byApartment.get(i.apartmentId)??{id:i.apartmentId,code:'Dữ liệu lịch sử',buildingId:''},createdBy:i.createdById?byUser.get(i.createdById)??null:null,publishedBy:i.publishedById?byUser.get(i.publishedById)??null:null,items:i.items.map(x=>({...x,serviceRequest:x.serviceRequestId?{id:x.serviceRequestId,code:x.serviceRequestCode??''}:null})),payments:i.payments.map(p=>({...p,confirmedBy:p.confirmedById?byUser.get(p.confirmedById)??null:null}))}));
  }
  private isFinanceStaff(user: AuthenticatedUser): boolean {
    return user.roles.some((role) =>
      [RoleCode.ADMIN, RoleCode.MANAGEMENT, RoleCode.ACCOUNTANT].some(
        (allowed) => allowed === role,
      ),
    );
  }

  private async invoiceWhere(
    user: AuthenticatedUser,
  ): Promise<Prisma.InvoiceWhereInput> {
    if (!this.isFinanceStaff(user))
      return {
        payerId: user.id,
        status: { not: InvoiceStatus.DRAFT },
      };
    if (user.roles.includes(RoleCode.ADMIN)) return {};
    const buildingIds =
      (await this.buildingAccess.accessibleStaffBuildingIds(user)) ?? [];
    const apartments=await this.directory.apartments({buildingIds});
    return {apartmentId:{in:apartments.map(a=>a.id)}};
  }

  private response(invoice: InvoiceWithDetails): object {
    const latestPayment = invoice.payments[0];
    const confirmedPayment = invoice.payments.find(
      (item) => item.status === PaymentStatus.CONFIRMED,
    );
    return {
      id: invoice.id,
      code: invoice.code,
      apartmentId: invoice.apartmentId,
      payerResidentId: invoice.payerId,
      billingMonth: invoice.billingMonth,
      issuedAt: invoice.issuedAt,
      dueDate: invoice.dueDate,
      status: invoice.status.toLowerCase(),
      totalAmount: invoice.totalAmount.toNumber(),
      createdById: invoice.createdById,
      createdByName: invoice.createdBy?.fullName ?? "Dữ liệu khởi tạo",
      publishedById: invoice.publishedById,
      publishedByName: invoice.publishedBy?.fullName ?? null,
      publishedAt: invoice.publishedAt,
      items: invoice.items.map((item) => ({
        id: item.id,
        serviceRequestId: item.serviceRequest?.id ?? null,
        serviceRequestCode: item.serviceRequest?.code ?? null,
        feeTypeId: item.feeTypeId,
        feeTypeCode: item.feeType?.code ?? null,
        feeTypeDescription: item.feeType?.description ?? null,
        source: item.serviceRequest
          ? "service"
          : item.feeType
            ? "catalog"
            : "manual",
        calculationType: item.serviceRequest
          ? "service"
          : (item.feeType?.calculationType.toLowerCase() ?? "manual"),
        calculationDescription: item.serviceRequest
          ? `Dịch vụ ${item.serviceRequest.code}: ${item.quantity.toNumber()} × ${item.unitPrice.toNumber().toLocaleString("vi-VN")} đồng`
          : item.feeType
            ? this.calculationDescription(
                item.feeType.calculationType,
                item.quantity.toNumber(),
                item.unitPrice.toNumber(),
              )
            : `Nhập trực tiếp: ${item.quantity.toNumber()} × ${item.unitPrice.toNumber().toLocaleString("vi-VN")} đồng`,
        name: item.name,
        quantity: item.quantity.toNumber(),
        unitPrice: item.unitPrice.toNumber(),
          amount: item.amount.toNumber(),
      })),
      paidAt: invoice.paidAt,
      paymentStatus: latestPayment?.status.toLowerCase() ?? null,
      paymentMethod: latestPayment?.method.toLowerCase() ?? null,
      paymentNote: latestPayment?.note ?? null,
      paymentProofUrl: latestPayment?.proofUrl ?? null,
      paymentSubmittedAt: latestPayment?.createdAt ?? null,
      paymentConfirmedByName: confirmedPayment?.confirmedBy?.fullName ?? null,
      transactionCode:
        latestPayment?.transactionCode ??
        confirmedPayment?.transactionCode ??
        null,
    };
  }

  private calculationDescription(
    type: FeeCalculationType,
    quantity: number,
    unitPrice: number,
  ): string {
    const price = unitPrice.toLocaleString("vi-VN");
    switch (type) {
      case FeeCalculationType.FIXED:
        return `Mức cố định: ${price} đồng/kỳ`;
      case FeeCalculationType.BY_AREA:
        return `Theo diện tích: ${quantity} m² × ${price} đồng/m²`;
      case FeeCalculationType.BY_QUANTITY:
        return `Theo số lượng: ${quantity} × ${price} đồng`;
    }
  }
}
