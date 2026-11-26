import type {Prisma} from '../generated/prisma/client';
import {businessDate} from '../../../../libs/common/src/business-date';

export function currentMembership(): Prisma.ApartmentMembershipWhereInput {
  const today=businessDate();
  return {status:'ACTIVE',startDate:{lte:today},OR:[{endDate:null},{endDate:{gte:today}}]};
}
