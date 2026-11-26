import {Body,ConflictException,Controller,NotFoundException,Post,SetMetadata,UnauthorizedException,UseGuards} from '@nestjs/common';
import {createHash} from 'node:crypto';
import {InternalGuard} from '../../../../libs/common/src/auth';
import {DirectoryClient} from '../../../../libs/common/src/directory-client';
import {ResidenceUnitOfWork} from '../database/residence-unit-of-work';
import {PeopleService} from '../people/people.service';
import {currentMembership} from '../residents/current-membership';
import {AccessDto,LookupApartmentsDto,LookupAssignmentsDto,LookupBuildingsDto,LookupMembershipsDto,ProvisionAssignmentsDto} from './internal.dto';

@Controller('internal/residence') @UseGuards(InternalGuard)
@SetMetadata('residence:read-only',true)
export class InternalController{
  constructor(private readonly work:ResidenceUnitOfWork,private readonly directory:DirectoryClient,private readonly people:PeopleService){}
  private get prisma(){return this.work.client;}
  @Post('access') async access(@Body()dto:AccessDto){
    const actor=await this.directory.actor(dto.userId);
    if(actor.status!=='ACTIVE'||actor.deleted||actor.mustChangePassword)throw new UnauthorizedException('Tài khoản không được phép truy cập.');
    const allBuildings=actor.roles.includes('ADMIN');const now=new Date();
    const assignments=actor.roles.some(role=>role!=='RESIDENT')?await this.prisma.staffBuildingAssignment.findMany({where:{userId:actor.id,isActive:true,startDate:{lte:now},OR:[{endDate:null},{endDate:{gte:now}}]},select:{buildingId:true}}):[];
    const memberships=await this.prisma.apartmentMembership.findMany({where:{userId:actor.id,...currentMembership(),apartment:{deletedAt:null}},include:{apartment:true},orderBy:[{isPrimary:'desc'},{startDate:'desc'}]});
    return {allBuildings,buildingIds:[...new Set(assignments.map(a=>a.buildingId))],apartmentIds:[...new Set(memberships.map(m=>m.apartmentId))],primaryApartmentCode:memberships[0]?.apartment.code??null};
  }
  @Post('apartments/lookup') async apartments(@Body()dto:LookupApartmentsDto){return {items:await this.prisma.apartment.findMany({where:{
    ...(dto.ids?{id:{in:dto.ids}}:{}),...(dto.codes?{code:{in:dto.codes}}:{}),...(dto.buildingIds?{buildingId:{in:dto.buildingIds}}:{}),...(dto.includeDeleted?{}:{deletedAt:null})},
    include:{building:true},orderBy:{code:'asc'}})};}
  @Post('buildings/lookup') async buildings(@Body()dto:LookupBuildingsDto){return {items:await this.prisma.building.findMany({where:dto.ids?{id:{in:dto.ids}}:{},orderBy:{name:'asc'}})};}
  @Post('memberships/lookup') async memberships(@Body()dto:LookupMembershipsDto){return {items:await this.prisma.apartmentMembership.findMany({where:{
    ...(dto.userIds?{userId:{in:dto.userIds}}:{}),...(dto.apartmentIds?{apartmentId:{in:dto.apartmentIds}}:{}),...(dto.includeInactive?{}:{...currentMembership(),apartment:{deletedAt:null}})},orderBy:{startDate:'desc'}})};}
  @Post('assignments/lookup') async assignments(@Body()dto:LookupAssignmentsDto){const now=new Date();return {items:await this.prisma.staffBuildingAssignment.findMany({where:{
    ...(dto.userIds?{userId:{in:dto.userIds}}:{}),...(dto.buildingIds?{buildingId:{in:dto.buildingIds}}:{}),...(dto.includeInactive?{}:{isActive:true,startDate:{lte:now},OR:[{endDate:null},{endDate:{gte:now}}]})},include:{building:true}})};}
  @Post('staff-directory') async staffDirectory(){const [buildings,assignments]=await Promise.all([this.prisma.building.findMany(),this.prisma.staffBuildingAssignment.findMany({include:{building:true}})]);return {buildings,assignments};}
  @Post('provision-assignments') @SetMetadata('residence:read-only',false) async provision(@Body()dto:ProvisionAssignmentsDto){
    return this.work.transaction(async tx=>{
      const hash=createHash('sha256').update(JSON.stringify({kind:'provision-assignments',userId:dto.userId,assignedById:dto.assignedById,buildingIds:[...new Set(dto.buildingIds)].sort()})).digest('hex');
      const previous=await tx.$queryRaw<Array<{payload_hash:string;result:unknown}>>`SELECT payload_hash,result FROM processed_commands WHERE operation_id=${dto.operationId}::uuid`;
      if(previous.length){if(previous[0].payload_hash!==hash)throw new ConflictException('Mã thao tác đã dùng cho nội dung khác.');return previous[0].result;}
      const [actor,users]=await Promise.all([this.directory.actor(dto.assignedById),this.people.lookup({ids:[dto.userId]})]);
      if(actor.status!=='ACTIVE'||actor.deleted||!actor.roles.includes('ADMIN'))throw new UnauthorizedException('Không có quyền phân công.');
      const staff=users[0];if(!staff||staff.deleted||!staff.roles.some(role=>['MANAGEMENT','ACCOUNTANT','RECEPTIONIST','SECURITY','TECHNICIAN'].includes(role)))throw new NotFoundException('Không tìm thấy tài khoản nhân viên hợp lệ.');
      const ids=[...new Set(dto.buildingIds)];const buildings=await tx.building.count({where:{id:{in:ids}}});
      if(buildings!==ids.length)throw new NotFoundException('Có tòa nhà được chọn không tồn tại.');
      for(const buildingId of ids)await tx.staffBuildingAssignment.upsert({where:{userId_buildingId:{userId:dto.userId,buildingId}},
        create:{userId:dto.userId,buildingId,assignedById:dto.assignedById},update:{isActive:true,endDate:null,assignedById:dto.assignedById}});
      const result={items:await tx.staffBuildingAssignment.findMany({where:{userId:dto.userId},include:{building:true}})};
      await tx.$executeRaw`INSERT INTO processed_commands(operation_id,kind,payload_hash,result) VALUES(${dto.operationId}::uuid,'provision-assignments',${hash},${JSON.stringify(result)}::jsonb)`;
      return result;
    });
  }
}
