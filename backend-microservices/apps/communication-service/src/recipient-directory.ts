import { Injectable } from '@nestjs/common';
import type { UserSummary } from '../../../libs/contracts/src';
import { DirectoryClient } from '../../../libs/common/src/directory-client';
type Assignment={userId:string;buildingId:string;isActive:boolean;startDate:string;endDate:string|null};
@Injectable()
export class RecipientDirectory {
 constructor(private readonly directory:DirectoryClient) {}
 private activeAssignment(a:Assignment,buildingId:string,now=new Date()) {
  return a.buildingId===buildingId && a.isActive && new Date(a.startDate)<=now && (!a.endDate||new Date(a.endDate)>=now);
 }
 private async scopedIds(buildingId:string) {
  const [apartments,staff]=await Promise.all([
   this.directory.apartments({buildingIds:[buildingId]}),
   this.directory.post<{assignments:Assignment[]}>('residence','/api/internal/residence/staff-directory',{}),
  ]);
  const memberships=apartments.length?await this.directory.memberships({apartmentIds:apartments.map(a=>a.id)}):[];
  const result=new Set(staff.assignments.filter(a=>this.activeAssignment(a,buildingId)).map(a=>a.userId));
  // Residence's lookup already applies start/end business dates inclusively.
  // Comparing its date-only endDate with the current instant drops residents
  // whose residence is still valid through today.
  for(const member of memberships)if(member.status==='ACTIVE')result.add(member.userId);
  return result;
 }
 async notification(input:{userId?:string;userIds?:string[];recipientIds?:string[];buildingId?:string;roles?:string[];excludeUserIds?:string[]}):Promise<string[]> {
  const explicit=[...new Set([...(input.userId?[input.userId]:[]),...(input.userIds??[]),...(input.recipientIds??[])])];
  const excluded=new Set(input.excludeUserIds??[]);
  let users:UserSummary[];
  if(explicit.length)users=await this.directory.users(explicit);
  else users=await this.directory.staff(input.roles);
  const scoped=input.buildingId?await this.scopedIds(input.buildingId):null;
  return users.filter(u=>u.status==='ACTIVE'&&!u.deleted&&!excluded.has(u.id))
   .filter(u=>explicit.length || (!input.roles?.length || u.roles.some(r=>input.roles!.includes(r))))
   .filter(u=>explicit.length || (u.roles.includes('ADMIN')&&input.roles?.includes('ADMIN')) || Boolean(scoped?.has(u.id)))
   .map(u=>u.id);
 }
 async announcement(input:{authorId:string;audience:string;buildingId:string|null}):Promise<string[]> {
  const [users,scoped]=await Promise.all([this.directory.users({}),input.buildingId?this.scopedIds(input.buildingId):Promise.resolve(null)]);
  return users.filter(u=>u.status==='ACTIVE'&&!u.deleted&&u.id!==input.authorId)
   .filter(u=>input.audience==='ALL'||(input.audience==='RESIDENTS'?u.roles.includes('RESIDENT'):u.roles.some(r=>r==='ADMIN'||r==='MANAGEMENT')))
   .filter(u=>scoped===null||scoped.has(u.id)).map(u=>u.id);
 }
}
