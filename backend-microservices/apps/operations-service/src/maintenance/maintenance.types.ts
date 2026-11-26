export const STATUSES = [
  'SUBMITTED',
  'RECEIVED',
  'IN_PROGRESS',
  'WAITING_RESIDENT',
  'COMPLETED',
  'CANCELLED',
] as const;
export type MaintenanceStatus = (typeof STATUSES)[number];

export interface MaintenanceHistory {
  id: string;
  status: MaintenanceStatus;
  note: string;
  actorName: string;
  createdAt: Date;
}

export interface MaintenanceRow {
  id: string;
  code: string;
  apartmentId: string;
  buildingId: string | null;
  requestedById: string;
  title: string;
  description: string;
  location: string;
  category: string;
  priority: string;
  status: MaintenanceStatus;
  imageUrls: string[];
  assignedTechnicianId: string | null;
  assignedTeamName: string | null;
  assignedById: string | null;
  assignedAt: Date | null;
  completedAt: Date | null;
  version: number;
  createdAt: Date;
  updatedAt: Date;
  history: MaintenanceHistory[];
}

export interface RequestScope {
  residentId?: string;
  technicianId?: string;
  apartmentIds?: string[];
}
