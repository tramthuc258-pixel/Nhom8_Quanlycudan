export interface StaffProfile {
  id: string;
  fullName: string;
  email: string;
  roles: string[];
}

export interface UserContext extends StaffProfile {
  status: string;
  mustChangePassword?: boolean;
  buildingIds: string[];
  apartmentIds: string[];
}

export interface ApartmentContext {
  id: string;
  buildingId: string;
  code: string;
  observerIds: string[];
}
