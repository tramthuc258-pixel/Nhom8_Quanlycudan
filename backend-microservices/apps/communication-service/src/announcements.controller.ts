import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Req, UseGuards } from '@nestjs/common';
import { AuthGuard, type AuthenticatedRequest, Roles, RolesGuard } from '../../../libs/common/src/auth';
import { AnnouncementsService } from './announcements.service';
import { CreateAnnouncementDto } from './dto/create-announcement.dto';
import { MarkAnnouncementsReadDto } from './dto/mark-announcements-read.dto';
@Controller('announcements')
@UseGuards(AuthGuard,RolesGuard)
export class AnnouncementsController {
 constructor(private readonly service:AnnouncementsService) {}
 @Get() list(@Req() req:AuthenticatedRequest){return this.service.findAll(req.user);}
 @Post() @Roles('ADMIN','MANAGEMENT') create(@Req() req:AuthenticatedRequest,@Body() dto:CreateAnnouncementDto){return this.service.create(req.user,dto);}
 @Patch(':id/toggle-published') @Roles('ADMIN','MANAGEMENT') toggle(@Param('id',ParseUUIDPipe) id:string,@Req() req:AuthenticatedRequest){return this.service.togglePublished(id,req.user);}
 @Delete(':id') @HttpCode(204) @Roles('ADMIN','MANAGEMENT') remove(@Param('id',ParseUUIDPipe) id:string,@Req() req:AuthenticatedRequest){return this.service.remove(id,req.user);}
 @Patch(':id/read') read(@Param('id',ParseUUIDPipe) id:string,@Req() req:AuthenticatedRequest){return this.service.markAsRead(id,req.user);}
 @Patch('read-all') readAll(@Body() dto:MarkAnnouncementsReadDto,@Req() req:AuthenticatedRequest){return this.service.markAllAsRead(dto.announcementIds,req.user);}
}
