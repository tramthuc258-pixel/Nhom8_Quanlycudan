import {Body,Controller,Post,UseGuards} from '@nestjs/common';
import {IsArray,IsUUID,ArrayMaxSize} from 'class-validator';
import {InternalGuard} from '../../../../libs/common/src/auth';
import {PrismaService} from '../database/prisma.service';
class ServiceLinksDto{@IsArray()@ArrayMaxSize(1000)@IsUUID('all',{each:true})requestIds!:string[];}
class UsageDto{@IsArray()@ArrayMaxSize(1000)@IsUUID('all',{each:true})ids!:string[];}
@Controller('internal/billing')@UseGuards(InternalGuard)
export class BillingInternalController {
 constructor(private readonly prisma:PrismaService){}
 @Post('service-links')async links(@Body()body:ServiceLinksDto){
  const items=await this.prisma.invoiceItem.findMany({where:{activeServiceRequestId:{in:body.requestIds},invoice:{status:{notIn:['DRAFT','CANCELLED']}}},include:{invoice:{select:{id:true,code:true}}}});
  return {items:items.map(i=>({requestId:i.activeServiceRequestId,invoiceItemId:i.id,invoiceId:i.invoice.id,invoiceCode:i.invoice.code}))};
 }
 @Post('apartments/usage')async usage(@Body()body:UsageDto){
  const rows=await this.prisma.invoice.findMany({where:{apartmentId:{in:body.ids}},select:{apartmentId:true},distinct:['apartmentId']});const used=new Set(rows.map(r=>r.apartmentId));
  return {items:body.ids.map(apartmentId=>({apartmentId,used:used.has(apartmentId)}))};
 }
}
