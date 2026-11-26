-- Operations owns 10 business tables; cross-service identifiers have no local replica foreign keys.
CREATE TYPE "ServiceCategory" AS ENUM ('CLEANING','LAUNDRY','TECHNICAL','TRANSPORTATION','CONVENIENCE');
CREATE TYPE "ServiceRequestStatus" AS ENUM ('PENDING','CONFIRMED','IN_PROGRESS','WAITING_RESIDENT','COMPLETED','CANCELLED');
CREATE TYPE "AmenityCategory" AS ENUM ('POOL','GYM','COMMUNITY_ROOM','SPORT','BARBECUE');
CREATE TYPE "AmenityBookingStatus" AS ENUM ('PENDING','APPROVED','CHECKED_IN','COMPLETED','NO_SHOW','REJECTED','CANCELLED','BLOCKED');
CREATE TYPE "TemporaryStayStatus" AS ENUM ('PENDING','APPROVED','CHECKED_IN','CHECKED_OUT','REJECTED','CANCELLED','EXPIRED');
CREATE TYPE "SecurityIncidentType" AS ENUM ('NOISE','DISORDER','SUSPICIOUS_PERSON','PROPERTY_DAMAGE','FIRE_SAFETY','DISPUTE','LOST_AND_FOUND','OTHER');
CREATE TYPE "SecurityIncidentStatus" AS ENUM ('REPORTED','REVIEWING','RESOLVED','CANCELLED');
CREATE TABLE services(
 id uuid PRIMARY KEY,name varchar(150) NOT NULL,description text,category "ServiceCategory" NOT NULL,
 unit_label varchar(50) NOT NULL,unit_price numeric(15,2) NOT NULL,estimated_duration_minutes integer,
 provider_name varchar(150),contact_phone varchar(20),is_active boolean NOT NULL DEFAULT true,
 created_at timestamptz(6) NOT NULL DEFAULT now(),updated_at timestamptz(6) NOT NULL
);
CREATE TABLE service_requests(
 id uuid PRIMARY KEY,code varchar(30) NOT NULL UNIQUE,service_id uuid NOT NULL REFERENCES services(id),
 apartment_id uuid NOT NULL,requested_by_id uuid NOT NULL,
 created_by_id uuid,assigned_to_id uuid,assigned_to_name varchar(150),quantity numeric(12,2) NOT NULL DEFAULT 1,
 unit_price numeric(15,2) NOT NULL,scheduled_at timestamptz(6) NOT NULL,note text,status "ServiceRequestStatus" NOT NULL DEFAULT 'PENDING',
 management_note text,completed_at timestamptz(6),created_at timestamptz(6) NOT NULL DEFAULT now(),updated_at timestamptz(6) NOT NULL
);
CREATE TABLE service_request_updates(
 id uuid PRIMARY KEY,service_request_id uuid NOT NULL REFERENCES service_requests(id) ON DELETE CASCADE,
 actor_id uuid NOT NULL,status "ServiceRequestStatus" NOT NULL,note text,created_at timestamptz(6) NOT NULL DEFAULT now()
);
CREATE INDEX ON services(category,is_active);
CREATE INDEX ON service_requests(service_id,status);
CREATE INDEX ON service_requests(apartment_id,status);
CREATE INDEX ON service_requests(requested_by_id,status);
CREATE INDEX ON service_requests(assigned_to_id,status);
CREATE INDEX ON service_request_updates(service_request_id,created_at);
CREATE INDEX ON service_request_updates(actor_id);
CREATE TABLE amenities (
  id uuid PRIMARY KEY, building_id uuid NOT NULL,
  name varchar(150) NOT NULL, description text, category "AmenityCategory" NOT NULL,
  capacity integer NOT NULL, slot_duration_minutes integer NOT NULL,
  opening_hour integer NOT NULL, closing_hour integer NOT NULL,
  fee numeric(15,2) NOT NULL DEFAULT 0, is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL
);
CREATE TABLE amenity_bookings (
  id uuid PRIMARY KEY, code varchar(30) NOT NULL UNIQUE,
  amenity_id uuid NOT NULL REFERENCES amenities(id), apartment_id uuid,
  resident_id uuid NOT NULL, reviewed_by_id uuid,
  processed_by_id uuid, start_at timestamptz NOT NULL, end_at timestamptz NOT NULL,
  attendee_count integer NOT NULL, note text,
  status "AmenityBookingStatus" NOT NULL DEFAULT 'PENDING', management_note text,
  reviewed_at timestamptz, checked_in_at timestamptz, completed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL,
  CHECK (end_at > start_at)
);
CREATE INDEX ON amenities (building_id, category, is_active);
CREATE INDEX ON amenity_bookings (amenity_id, start_at, end_at);
CREATE INDEX ON amenity_bookings (resident_id, status);
CREATE TABLE temporary_stays(
 id uuid PRIMARY KEY,apartment_id uuid NOT NULL,declared_by_id uuid NOT NULL,
 reviewed_by_id uuid,checked_in_by_id uuid,checked_out_by_id uuid,
 guest_full_name varchar(150) NOT NULL,guest_date_of_birth date,guest_phone varchar(20),relationship_to_resident varchar(100),
 start_date date NOT NULL,end_date date NOT NULL,purpose varchar(500),status "TemporaryStayStatus" NOT NULL DEFAULT 'PENDING',review_note text,
 reviewed_at timestamptz(6),checked_in_at timestamptz(6),checked_out_at timestamptz(6),created_at timestamptz(6) NOT NULL DEFAULT now(),updated_at timestamptz(6) NOT NULL
);
CREATE TABLE security_incidents(
 id uuid PRIMARY KEY,code varchar(30) NOT NULL UNIQUE,building_id uuid NOT NULL,apartment_id uuid,
 reported_by_id uuid NOT NULL,resolved_by_id uuid,
 assigned_to_id uuid,assigned_by_id uuid,
 type "SecurityIncidentType" NOT NULL,title varchar(200) NOT NULL,description text NOT NULL,location varchar(255),occurred_at timestamptz(6) NOT NULL,
 status "SecurityIncidentStatus" NOT NULL DEFAULT 'REPORTED',resolution_note text,resolved_at timestamptz(6),assigned_at timestamptz(6),
 created_at timestamptz(6) NOT NULL DEFAULT now(),updated_at timestamptz(6) NOT NULL
);
CREATE TABLE security_incident_updates(
 id uuid PRIMARY KEY,security_incident_id uuid NOT NULL REFERENCES security_incidents(id) ON DELETE CASCADE,actor_id uuid NOT NULL,
 status "SecurityIncidentStatus" NOT NULL,note text,created_at timestamptz(6) NOT NULL DEFAULT now()
);
CREATE INDEX ON temporary_stays(apartment_id,start_date,end_date);
CREATE INDEX ON temporary_stays(status);
CREATE INDEX ON security_incidents(building_id,status);
CREATE INDEX ON security_incidents(apartment_id);
CREATE INDEX ON security_incidents(occurred_at);
CREATE INDEX ON security_incidents(assigned_to_id,status);
CREATE INDEX ON security_incident_updates(security_incident_id,created_at);
CREATE INDEX ON security_incident_updates(actor_id);
CREATE TABLE IF NOT EXISTS maintenance_requests (
  id uuid PRIMARY KEY,
  code varchar(30) NOT NULL UNIQUE,
  apartment_id uuid NOT NULL,
  requested_by_id uuid NOT NULL,
  title varchar(200) NOT NULL,
  description text NOT NULL,
  location varchar(255) NOT NULL,
  category varchar(30) NOT NULL,
  priority varchar(20) NOT NULL DEFAULT 'NORMAL',
  status varchar(30) NOT NULL DEFAULT 'SUBMITTED',
  image_urls jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE maintenance_requests
  ADD COLUMN IF NOT EXISTS building_id uuid,
  ADD COLUMN IF NOT EXISTS assigned_technician_id uuid,
  ADD COLUMN IF NOT EXISTS assigned_team_name varchar(150),
  ADD COLUMN IF NOT EXISTS assigned_by_id uuid,
  ADD COLUMN IF NOT EXISTS assigned_at timestamptz,
  ADD COLUMN IF NOT EXISTS completed_at timestamptz,
  ADD COLUMN IF NOT EXISTS version integer NOT NULL DEFAULT 0;
CREATE TABLE IF NOT EXISTS maintenance_updates (
  id uuid PRIMARY KEY,
  maintenance_request_id uuid NOT NULL REFERENCES maintenance_requests(id),
  actor_id uuid NOT NULL,
  actor_name varchar(150) NOT NULL,
  status varchar(30) NOT NULL,
  note text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS maintenance_updates_request_idx
  ON maintenance_updates(maintenance_request_id, created_at);
CREATE INDEX IF NOT EXISTS maintenance_requests_user_idx
  ON maintenance_requests(requested_by_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS maintenance_requests_building_idx
  ON maintenance_requests(building_id, assigned_technician_id);

CREATE TABLE outbox_events(event_id uuid PRIMARY KEY,payload jsonb NOT NULL,created_at timestamptz NOT NULL DEFAULT now(),delivered_at timestamptz,attempts integer NOT NULL DEFAULT 0,available_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX outbox_pending ON outbox_events(available_at,created_at) WHERE delivered_at IS NULL;
ALTER TABLE maintenance_requests ADD CONSTRAINT maintenance_status_valid CHECK(status IN ('SUBMITTED','RECEIVED','IN_PROGRESS','WAITING_RESIDENT','COMPLETED','CANCELLED'));
ALTER TABLE maintenance_requests ADD CONSTRAINT maintenance_version_nonnegative CHECK(version >= 0);
ALTER TABLE temporary_stays ADD CONSTRAINT temporary_stay_interval CHECK(end_date >= start_date);
ALTER TABLE service_requests ADD CONSTRAINT service_request_quantity CHECK(quantity > 0 AND unit_price >= 0);
