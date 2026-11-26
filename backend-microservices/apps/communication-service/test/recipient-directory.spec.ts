import { DirectoryClient } from '../../../libs/common/src/directory-client';
import { RecipientDirectory } from '../src/recipient-directory';

describe('Announcement recipients', () => {
  const users = [
    { id: 'author', roles: ['ADMIN'], status: 'ACTIVE' },
    { id: 'manager-a', roles: ['MANAGEMENT'], status: 'ACTIVE' },
    { id: 'resident-a', roles: ['RESIDENT'], status: 'ACTIVE' },
    { id: 'accountant-a', roles: ['ACCOUNTANT'], status: 'ACTIVE' },
    { id: 'security-a', roles: ['SECURITY'], status: 'ACTIVE' },
    { id: 'resident-b', roles: ['RESIDENT'], status: 'ACTIVE' },
    { id: 'locked', roles: ['RESIDENT'], status: 'LOCKED' },
    { id: 'deleted', roles: ['RESIDENT'], status: 'ACTIVE', deleted: true },
  ];
  const memberships = ['resident-a', 'locked', 'deleted'].map(userId => ({
    userId, apartmentId: 'apartment-a', status: 'ACTIVE',
    // The residence owner has already validated this inclusive end date.
    endDate: new Date().toISOString().slice(0, 10),
  }));
  const directory = {
    users: jest.fn(async () => users),
    apartments: jest.fn(async () => [{ id: 'apartment-a', buildingId: 'building-a' }]),
    memberships: jest.fn(async () => memberships),
    post: jest.fn(async () => ({ assignments: ['manager-a', 'accountant-a', 'security-a'].map(userId => ({
      userId, buildingId: 'building-a', isActive: true, startDate: '2020-01-01', endDate: null,
    })) })),
  } as unknown as DirectoryClient;
  const recipients = new RecipientDirectory(directory);
  const input = { authorId: 'author', buildingId: 'building-a' };

  it('includes current residents through their last residence day, excluding other buildings and disabled accounts', async () => {
    expect(await recipients.announcement({ ...input, audience: 'RESIDENTS' })).toEqual(['resident-a']);
  });

  it('limits the managers audience to management roles', async () => {
    expect(await recipients.announcement({ ...input, audience: 'MANAGERS' })).toEqual(['manager-a']);
  });

  it('includes other staff only for the all audience', async () => {
    expect(await recipients.announcement({ ...input, audience: 'ALL' })).toEqual([
      'manager-a', 'resident-a', 'accountant-a', 'security-a',
    ]);
  });
});
