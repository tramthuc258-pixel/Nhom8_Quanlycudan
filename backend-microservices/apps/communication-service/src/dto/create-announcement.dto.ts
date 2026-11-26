import { Transform } from 'class-transformer';
import { IsBoolean, IsDateString, IsIn, IsOptional, IsString, IsUUID, MaxLength, MinLength } from 'class-validator';

// Older Flutter clients send local ISO strings without an offset. Keep their
// Vietnam wall-clock intent independent of the Docker host's time zone.
function publicationInstant(value: unknown): unknown {
 if(typeof value!=='string')return value;
 const text=value.trim();
 if(/^\d{4}-\d{2}-\d{2}$/.test(text))return text+'T00:00:00+07:00';
 return text.includes('T')&&!/(?:Z|[+-]\d{2}:?\d{2})$/i.test(text)?text+'+07:00':text;
}
export class CreateAnnouncementDto {
 @IsOptional() @IsUUID() buildingId?:string;
 @Transform(({value}: {value:unknown})=>typeof value==='string'?value.trim():value)
 @IsString() @MinLength(5) @MaxLength(120) title!:string;
 @Transform(({value}: {value:unknown})=>typeof value==='string'?value.trim():value)
 @IsString() @MinLength(10) @MaxLength(2000) content!:string;
 @IsIn(['GENERAL','MAINTENANCE','BILLING','EVENT','EMERGENCY']) category!:string;
 @IsIn(['NORMAL','IMPORTANT','URGENT']) priority!:string;
 @IsIn(['ALL','RESIDENTS','MANAGERS']) audience!:string;
 @Transform(({value}: {value:unknown})=>publicationInstant(value))
 @IsDateString() publishedAt!:string;
 @IsOptional() @Transform(({value}: {value:unknown})=>publicationInstant(value))
 @IsDateString() expiresAt?:string;
 @IsBoolean() isPinned!:boolean;
 @IsBoolean() isPublished!:boolean;
}
