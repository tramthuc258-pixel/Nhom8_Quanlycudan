import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import type { AuthenticatedUser } from '../auth/auth.types';
import { ResidenceUnitOfWork } from '../database/residence-unit-of-work';
import { PeopleService } from '../people/people.service';
import type { SaveStaffBuildingAssignmentDto } from './dto/save-staff-building-assignment.dto';

const STAFF_ROLES=['MANAGEMENT','ACCOUNTANT','RECEPTIONIST','SECURITY','TECHNICIAN'];
@Injectable()
export class StaffService {
  constructor(private readonly work:ResidenceUnitOfWork,private readonly people:PeopleService){}
  private get prisma(){return this.work.client;}
  async findAll(){
    return {items:await this.responses(await this.prisma.staffBuildingAssignment.findMany({include:{building:true},orderBy:[{isActive:'desc'},{createdAt:'desc'}]}))};
  }
  async findMine(user:AuthenticatedUser){
    if(user.roles.includes('ADMIN'))return {globalAccess:true,items:await this.prisma.building.findMany({orderBy:{name:'asc'},select:{id:true,code:true,name:true}})};
    const now=new Date();
    const rows=await this.prisma.staffBuildingAssignment.findMany({where:{userId:user.id,isActive:true,startDate:{lte:now},OR:[{endDate:null},{endDate:{gte:now}}]},include:{building:true},orderBy:{building:{name:'asc'}}});
    return {globalAccess:false,items:await this.responses(rows)};
  }
  async save(dto:SaveStaffBuildingAssignmentDto,admin:AuthenticatedUser){
    const startDate=dto.startDate?new Date(dto.startDate):new Date();
    const endDate=dto.endDate?new Date(dto.endDate):null;
    if(endDate&&endDate<startDate)throw new BadRequestException('Ngày kết thúc phải sau ngày bắt đầu.');
    const [staff]=await this.people.lookup({ids:[dto.userId]});
    if(!staff||staff.deleted)throw new NotFoundException('Không tìm thấy nhân viên.');
    if(!staff.roles.some(role=>STAFF_ROLES.includes(role)))throw new ConflictException('Chỉ có thể phân công tài khoản nhân viên cho tòa nhà.');
    if(!await this.prisma.building.findUnique({where:{id:dto.buildingId}}))throw new NotFoundException('Không tìm thấy tòa nhà.');
    const row=await this.prisma.staffBuildingAssignment.upsert({where:{userId_buildingId:{userId:dto.userId,buildingId:dto.buildingId}},
      update:{assignedById:admin.id,startDate,endDate,isActive:true},create:{userId:dto.userId,buildingId:dto.buildingId,assignedById:admin.id,startDate,endDate},include:{building:true}});
    return (await this.responses([row]))[0];
  }
  async end(id:string,admin:AuthenticatedUser){
    const row=await this.prisma.staffBuildingAssignment.findUnique({where:{id}});
    if(!row)throw new NotFoundException('Không tìm thấy phân công.');
    if(!row.isActive)throw new ConflictException('Phân công này đã kết thúc trước đó.');
    const ended=await this.prisma.staffBuildingAssignment.update({where:{id},data:{isActive:false,endDate:new Date(),assignedById:admin.id},include:{building:true}});
    return (await this.responses([ended]))[0];
  }
  private async responses(rows:Array<{id:string;userId:string;assignedById:string|null;building:{id:string;code:string;name:string};startDate:Date;endDate:Date|null;isActive:boolean;createdAt:Date;updatedAt:Date}>){
    const users=await this.people.users(rows.flatMap(row=>[row.userId,row.assignedById??'']));
    return rows.map(row=>{const user=users.get(row.userId);const assigner=users.get(row.assignedById??'');return {
      id:row.id,user:{id:row.userId,fullName:user?.fullName??'',email:user?.email??'',status:user?.status??'INACTIVE',roles:user?.roles??[]},
      building:{id:row.building.id,code:row.building.code,name:row.building.name},assignedBy:assigner?{id:assigner.id,fullName:assigner.fullName}:null,
      startDate:row.startDate,endDate:row.endDate,isActive:row.isActive,createdAt:row.createdAt,updatedAt:row.updatedAt};});
  }
}
