import {
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  NotFoundException,
  UseGuards,
} from '@nestjs/common';
import { CurrentUser, AuthGuard } from '../../../libs/common/src/auth';
import type { Actor as AuthenticatedUser } from '../../../libs/contracts/src';
import { NotificationsRepository } from './notifications.repository';

@Controller(['notifications','micro/notifications'])
@UseGuards(AuthGuard)
export class NotificationsController {
  constructor(private readonly repository: NotificationsRepository) {}

  @Get()
  async findAll(@CurrentUser() user: AuthenticatedUser): Promise<object> {
    const items = (await this.repository.findForUser(user.id)).map((item) => ({
      ...item,
      type: item.type.toLowerCase(),
      isRead: item.readAt !== null,
    }));
    return { items, unreadCount: items.filter((item) => !item.isRead).length };
  }

  @Patch('read-all')
  markAllRead(@CurrentUser() user: AuthenticatedUser): Promise<object> {
    return this.repository.markAllRead(user.id);
  }

  @Patch(':id/read')
  async markRead(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<object> {
    const item = await this.repository.markRead(id, user.id) as { type: string; readAt: Date | null } | null;
    if (!item) throw new NotFoundException('Không tìm thấy thông báo.');
    return { ...item, type: item.type.toLowerCase(), isRead: item.readAt !== null };
  }
}
