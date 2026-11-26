import {Body,Controller,Get,Param,ParseUUIDPipe,Patch,Post,Req,UseGuards} from '@nestjs/common';
import type {Request} from 'express';
import {AuthGuard,Roles,RolesGuard} from '../../../../libs/common/src/auth';
import type {AuthenticatedUser} from '../auth/auth.types';
import {SaveStaffBuildingAssignmentDto} from './dto/save-staff-building-assignment.dto';
import {StaffService} from './staff.service';
type UserRequest=Request&{user:AuthenticatedUser};
@Controller('staff-building-assignments')
@UseGuards(AuthGuard,RolesGuard)
export class StaffController{
  constructor(private readonly staff:StaffService){}
  @Get('me') mine(@Req() req:UserRequest){return this.staff.findMine(req.user);}
  @Get() @Roles('ADMIN') all(){return this.staff.findAll();}
  @Post() @Roles('ADMIN') save(@Body() dto:SaveStaffBuildingAssignmentDto,@Req()req:UserRequest){return this.staff.save(dto,req.user);}
  @Patch(':id/end') @Roles('ADMIN') end(@Param('id',ParseUUIDPipe)id:string,@Req()req:UserRequest){return this.staff.end(id,req.user);}
}
