export interface Actor {
  id: string; email: string; fullName: string; phone: string | null;
  dateOfBirth: string | null; contactAddress: string | null; avatarUrl: string | null;
  status: string; mustChangePassword: boolean; roles: string[];
  deleted?: boolean;
}
export interface AccessContext {
  allBuildings: boolean; buildingIds: string[]; apartmentIds: string[];
  primaryApartmentCode?: string | null;
}
export interface UserSummary extends Actor {}
export interface ApartmentSummary {
  id: string; code: string; buildingId: string; area: number | string;
  floor?: number; status?: string; building?: Record<string, unknown>;
  [key: string]: any;
}
export interface BuildingSummary { id: string; code?: string; name: string; [key: string]: any }
export interface MembershipSummary {
  id: string; userId: string; apartmentId: string; status: string; type: string;
  isPrimary: boolean; startDate?: string; endDate?: string | null; [key: string]: any;
}
export interface ServiceLink { requestId: string; invoiceId: string; invoiceCode: string; invoiceItemId: string }
