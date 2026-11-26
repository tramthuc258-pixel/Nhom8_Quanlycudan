import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../database/prisma.service';
import { FeeCalculationType, Prisma, type FeeType } from '../generated/prisma/client';
import type { CreateFeeTypeDto, SaveFeeTypeDto } from '../dto/save-fee-type.dto';

@Injectable()
export class FeeTypesService {
  constructor(private readonly prisma: PrismaService) {}

  async catalog() {
    const fees = await this.prisma.feeType.findMany({
      include: { _count: { select: { invoiceItems: true } } },
      orderBy: [{ isActive: 'desc' }, { name: 'asc' }],
    });
    return { items: fees.map(fee => this.response(fee, fee._count.invoiceItems > 0)) };
  }

  async create(dto: CreateFeeTypeDto) {
    try {
      return this.response(await this.prisma.feeType.create({ data: {
        ...this.data(dto), code: dto.code,
      } }), false);
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException('Mã loại phí đã tồn tại. Hãy dùng mã khác hoặc bật lại loại phí cũ.');
      }
      throw error;
    }
  }

  async update(id: string, dto: SaveFeeTypeDto) {
    return this.prisma.$transaction(async tx => {
      // Serializes edits and prevents a catalog change midway through invoice creation.
      await tx.$queryRaw`SELECT id FROM fee_types WHERE id = ${id}::uuid FOR UPDATE`;
      const current = await tx.feeType.findUnique({ where: { id }, include: {
        _count: { select: { invoiceItems: true } },
      } });
      if (!current) throw new NotFoundException('Không tìm thấy loại phí.');
      const used = current._count.invoiceItems > 0;
      if (used && current.calculationType !== dto.calculationType.toUpperCase()) {
        throw new ConflictException('Loại phí đã có trên hóa đơn. Giữ cách tính cũ và tạo loại phí mới nếu cần đổi cách tính.');
      }
      return this.response(await tx.feeType.update({ where: { id }, data: this.data(dto) }), used);
    });
  }

  private data(dto: SaveFeeTypeDto) {
    return { name: dto.name, description: dto.description || null,
      calculationType: dto.calculationType.toUpperCase() as FeeCalculationType,
      defaultUnitPrice: dto.defaultUnitPrice, isActive: dto.isActive };
  }

  private response(fee: FeeType, used: boolean) {
    return { id: fee.id, code: fee.code, name: fee.name, description: fee.description,
      calculationType: fee.calculationType.toLowerCase(), defaultUnitPrice: fee.defaultUnitPrice.toNumber(),
      isActive: fee.isActive, hasInvoiceItems: used };
  }
}
