export const MAINTENANCE_CREATED_EVENT = "maintenance.created.v1";

export interface MaintenanceCreatedEvent {
  eventId: string;
  eventName: typeof MAINTENANCE_CREATED_EVENT;
  eventVersion: 1;
  occurredAt: string;
  data: {
    maintenanceRequestId: string;
    code: string;
    apartmentId: string;
    requestedById: string;
    title: string;
    priority: string;
    recipientIds?: string[];
  };
}

export const MAINTENANCE_UPDATED_EVENT = "maintenance.updated.v1";

export interface MaintenanceUpdatedEvent {
  eventId: string;
  eventName: typeof MAINTENANCE_UPDATED_EVENT;
  eventVersion: 1;
  occurredAt: string;
  data: {
    maintenanceRequestId: string;
    code: string;
    status: string;
    action: "ASSIGNED" | "STATUS_CHANGED" | "CONFIRMED" | "REOPENED";
    note: string;
    recipientIds: string[];
  };
}
