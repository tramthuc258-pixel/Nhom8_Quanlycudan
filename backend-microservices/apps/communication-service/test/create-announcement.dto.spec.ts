import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CreateAnnouncementDto } from '../src/dto/create-announcement.dto';

const announcement = {
  title: 'Lịch cúp điện', content: 'Nội dung bản tin dành cho cư dân.',
  category: 'GENERAL', priority: 'NORMAL', audience: 'RESIDENTS',
  isPinned: false, isPublished: true,
};

describe('Announcement publication time', () => {
  it.each([
    ['2026-11-26T21:30:00.000', '2026-11-26T14:30:00.000Z'],
    ['2026-11-26', '2026-11-25T17:00:00.000Z'],
    ['2026-11-26T21:30:00+07:00', '2026-11-26T14:30:00.000Z'],
    ['2026-11-26T14:30:00.000Z', '2026-11-26T14:30:00.000Z'],
  ])('preserves the intended instant for %s', async (publishedAt, expected) => {
    const dto = plainToInstance(CreateAnnouncementDto, { ...announcement, publishedAt });
    expect(await validate(dto)).toEqual([]);
    expect(new Date(dto.publishedAt).toISOString()).toBe(expected);
  });

  it('applies the same legacy Vietnam clock rule to expiry', async () => {
    const dto = plainToInstance(CreateAnnouncementDto, {
      ...announcement, publishedAt: '2026-11-26T21:30:00', expiresAt: '2026-11-27T08:00:00',
    });
    expect(await validate(dto)).toEqual([]);
    expect(new Date(dto.expiresAt!).toISOString()).toBe('2026-11-27T01:00:00.000Z');
  });

  it.each(['not-a-date', 123, null])('rejects an invalid publication date: %s', async publishedAt => {
    const dto = plainToInstance(CreateAnnouncementDto, { ...announcement, publishedAt });
    expect((await validate(dto)).some(error => error.property === 'publishedAt')).toBe(true);
  });
});
