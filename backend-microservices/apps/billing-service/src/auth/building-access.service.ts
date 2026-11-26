import {ForbiddenException,Injectable,NotFoundException} from '@nestjs/common';
import type {Actor} from '../../../../libs/contracts/src';
import {DirectoryClient} from '../../../../libs/common/src/directory-client';
@Injectable()
export class BuildingAccessService {
 constructor(private readonly directory:DirectoryClient){}
 isAdmin(user:Actor){return user.roles.includes('ADMIN');}
 async accessibleStaffBuildingIds(user:Actor):Promise<string[]|null>{const access=await this.directory.access(user.id);return access.allBuildings?null:access.buildingIds;}
 async assertBuildingAccess(user:Actor,buildingId:string){const ids=await this.accessibleStaffBuildingIds(user);if(ids!==null&&!ids.includes(buildingId))throw new ForbiddenException('Bạn không phụ trách tòa nhà này.');}
 async apartmentBuildingId(id:string){const a=(await this.directory.apartments({ids:[id],includeDeleted:true}))[0];if(!a)throw new NotFoundException('Không tìm thấy căn hộ.');return a.buildingId;}
 async assertApartmentAccess(user:Actor,id:string){const buildingId=await this.apartmentBuildingId(id);await this.assertBuildingAccess(user,buildingId);return buildingId;}
}
