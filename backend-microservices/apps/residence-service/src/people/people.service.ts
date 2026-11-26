import { Injectable } from '@nestjs/common';
import { DirectoryClient } from '../../../../libs/common/src/directory-client';

export interface Person {
  id:string;email:string;fullName:string;phone?:string|null;status:string;
  roles:string[];deleted?:boolean;mustChangePassword?:boolean;
}
@Injectable()
export class PeopleService {
  constructor(private readonly directory:DirectoryClient){}
  async lookup(query:{ids?:string[];emails?:string[];status?:string;roleCodes?:string[]}):Promise<Person[]> {
    return (await this.directory.post<{items:Person[]}>('auth','/api/internal/auth/users/lookup',query)).items;
  }
  async users(ids:string[]):Promise<Map<string,Person>> {
    const unique=[...new Set(ids.filter(Boolean))];
    if(!unique.length)return new Map();
    return new Map((await this.lookup({ids:unique})).map(user=>[user.id,user]));
  }
  async enrich<T extends object>(rows:T[],relations:Record<string,string>):Promise<Array<T & Record<string,Person|null>>> {
    const ids=rows.flatMap(row=>Object.values(relations).map(key=>(row as Record<string,unknown>)[key] as string));
    const users=await this.users(ids);
    return rows.map(row=>Object.assign({},row,Object.fromEntries(Object.entries(relations).map(([name,key])=>{
      const id=(row as Record<string,unknown>)[key] as string;
      return [name,id?users.get(id)??null:null];
    }))));
  }
  async verifications<T extends {userId:string;reviewedById?:string|null;apartment?:{id:string;memberships?:Array<{userId:string}>}}>(rows:T[]) {
    const users=await this.users(rows.flatMap(row=>[row.userId,row.reviewedById??'',...(row.apartment?.memberships??[]).map(m=>m.userId)]));
    return rows.map(row=>({...row,user:users.get(row.userId),reviewedBy:users.get(row.reviewedById??''),
      apartment:row.apartment?{...row.apartment,memberships:row.apartment.memberships?.map(m=>({...m,user:users.get(m.userId)}))}:undefined}));
  }
}
