import { IsArray, IsBoolean, IsOptional, IsString, IsUUID, MaxLength, ArrayMaxSize } from 'class-validator';
export class AccessDto{@IsUUID() userId!:string;}
export class LookupApartmentsDto{
  @IsOptional() @IsArray() @ArrayMaxSize(1000) @IsUUID('all',{each:true}) ids?:string[];
  @IsOptional() @IsArray() @ArrayMaxSize(1000) @IsString({each:true}) @MaxLength(30,{each:true}) codes?:string[];
  @IsOptional() @IsArray() @ArrayMaxSize(1000) @IsUUID('all',{each:true}) buildingIds?:string[];
  @IsOptional() @IsBoolean() includeDeleted?:boolean;
}
export class LookupBuildingsDto{@IsOptional() @IsArray() @ArrayMaxSize(1000) @IsUUID('all',{each:true}) ids?:string[];}
export class LookupMembershipsDto{
  @IsOptional() @IsArray() @ArrayMaxSize(1000) @IsUUID('all',{each:true}) userIds?:string[];
  @IsOptional() @IsArray() @ArrayMaxSize(1000) @IsUUID('all',{each:true}) apartmentIds?:string[];
  @IsOptional() @IsBoolean() includeInactive?:boolean;
}
export class LookupAssignmentsDto{
  @IsOptional() @IsArray() @ArrayMaxSize(1000) @IsUUID('all',{each:true}) userIds?:string[];
  @IsOptional() @IsArray() @ArrayMaxSize(1000) @IsUUID('all',{each:true}) buildingIds?:string[];
  @IsOptional() @IsBoolean() includeInactive?:boolean;
}
export class ProvisionAssignmentsDto{
  @IsUUID() operationId!:string;
  @IsUUID() userId!:string;
  @IsUUID() assignedById!:string;
  @IsArray() @ArrayMaxSize(1000) @IsUUID('all',{each:true}) buildingIds!:string[];
}
