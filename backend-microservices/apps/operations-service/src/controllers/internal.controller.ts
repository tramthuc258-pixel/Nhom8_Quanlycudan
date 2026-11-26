import { Body, Controller, Get, Post, UseGuards } from '@nestjs/common';
import { ArrayMaxSize, IsArray, IsOptional, IsUUID } from 'class-validator';
import { InternalGuard } from '../../../../libs/common/src/auth';
import { PrismaService } from '../database/prisma.service';
import { OperationsDirectory } from '../services/operations-directory.service';

class CandidatesDto {
  @IsOptional() @IsArray() @ArrayMaxSize(2000) @IsUUID(undefined, { each: true }) ids?: string[];
  @IsOptional() @IsArray() @ArrayMaxSize(2000) @IsUUID(undefined, { each: true }) apartmentIds?: string[];
  @IsOptional() @IsArray() @ArrayMaxSize(2000) @IsUUID(undefined, { each: true }) buildingIds?: string[];
}
class ApartmentIdsDto { @IsArray() @ArrayMaxSize(2000) @IsUUID(undefined, { each: true }) ids!: string[]; }

@Controller('internal/operations')
@UseGuards(InternalGuard)
export class OperationsInternalController {
  constructor(private readonly prisma: PrismaService, private readonly directory: OperationsDirectory) {}
  @Post('billing-candidates')
  async candidates(@Body() dto: CandidatesDto) {
    const buildingApartments = dto.buildingIds ? (dto.buildingIds.length
      ? await this.directory.client.apartments({ buildingIds: dto.buildingIds }) : []) : undefined;
    const allowedIds = dto.apartmentIds?.filter((id) => !buildingApartments || buildingApartments.some((a) => a.id === id))
      ?? buildingApartments?.map((a) => a.id);
    const requests = await this.prisma.serviceRequest.findMany({ where: {
      status: 'COMPLETED', unitPrice: { gt: 0 }, ...(dto.ids ? { id: { in: dto.ids } } : {}),
      ...(allowedIds ? { apartmentId: { in: allowedIds } } : {}),
    }, include: { service: true }, orderBy: [{ completedAt: 'asc' }, { id: 'asc' }] });
    return { items: requests.map((r) => ({ id: r.id, code: r.code, apartmentId: r.apartmentId,
      requestedById: r.requestedById, status: r.status, quantity: r.quantity.toNumber(), unitPrice: r.unitPrice.toNumber(),
      completedAt: r.completedAt, serviceName: r.service.name, service: { id: r.service.id, name: r.service.name } })) };
  }

  @Post('apartments/usage')
  async usage(@Body() { ids }: ApartmentIdsDto) {
    if (!ids.length) return { items: [] };
    const [maintenance, service, amenity, stays, security] = await Promise.all([
      this.prisma.maintenanceRequest.findMany({ where: { apartmentId: { in: ids } }, select: { apartmentId: true }, distinct: ['apartmentId'] }),
      this.prisma.serviceRequest.findMany({ where: { apartmentId: { in: ids } }, select: { apartmentId: true }, distinct: ['apartmentId'] }),
      this.prisma.amenityBooking.findMany({ where: { apartmentId: { in: ids } }, select: { apartmentId: true }, distinct: ['apartmentId'] }),
      this.prisma.temporaryStay.findMany({ where: { apartmentId: { in: ids } }, select: { apartmentId: true }, distinct: ['apartmentId'] }),
      this.prisma.securityIncident.findMany({ where: { apartmentId: { in: ids } }, select: { apartmentId: true }, distinct: ['apartmentId'] }),
    ]);
    const used = new Set([...maintenance, ...service, ...amenity, ...stays, ...security].map((r) => r.apartmentId));
    return { items: ids.map((apartmentId) => ({ apartmentId, used: used.has(apartmentId) })) };
  }
}

@Controller('health')
export class OperationsHealthController {
  constructor(private readonly prisma: PrismaService) {}
  @Get() async health() { await this.prisma.$queryRaw`SELECT 1`; return { status: 'ok', service: 'operations-service' }; }
}
