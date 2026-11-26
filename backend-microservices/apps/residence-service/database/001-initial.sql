-- Residence owns business data only. Remote users are scalar IDs, never local replicas.

CREATE TYPE "UserStatus" AS ENUM ('ACTIVE','INACTIVE','LOCKED');

CREATE TYPE "RoleCode" AS ENUM ('RESIDENT','MANAGEMENT','ADMIN','ACCOUNTANT','RECEPTIONIST','SECURITY','TECHNICIAN');

CREATE TYPE "ApartmentStatus" AS ENUM ('OCCUPIED','VACANT','UNDER_MAINTENANCE');

CREATE TYPE "MembershipType" AS ENUM ('OWNER','TENANT');

CREATE TYPE "MembershipStatus" AS ENUM ('ACTIVE','ENDED');

CREATE TYPE "ResidenceVerificationStatus" AS ENUM ('PENDING','APPROVED','REJECTED');

CREATE TYPE "HouseholdMemberStatus" AS ENUM ('ACTIVE','ENDED');

CREATE TYPE "HousingTransactionType" AS ENUM ('RENT','PURCHASE');

CREATE TYPE "HousingListingStatus" AS ENUM ('PENDING_APPROVAL','AVAILABLE','REJECTED','CLOSED');

CREATE TYPE "HousingApplicationStatus" AS ENUM ('PENDING','COMPLETED','REJECTED','CANCELLED');

CREATE TYPE "HousingInquiryStatus" AS ENUM ('NEW','CONTACTED','CLOSED');

CREATE TYPE "HousingContractStatus" AS ENUM ('SIGNED','ACTIVE','ENDED','CANCELLED');

CREATE TYPE "NotificationType" AS ENUM ('INVOICE','MAINTENANCE','HOUSING','AMENITY','SERVICE','SYSTEM');

CREATE TABLE "buildings" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  "code" varchar(30) NOT NULL UNIQUE,
  "name" varchar(150) NOT NULL,
  "address" varchar(500) NOT NULL,
  "floors" integer NOT NULL,
  "created_at" timestamptz(6) NOT NULL DEFAULT now(),
  "updated_at" timestamptz(6) NOT NULL
);

CREATE TABLE "staff_building_assignments" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  "user_id" uuid NOT NULL,
  "building_id" uuid NOT NULL,
  "assigned_by_id" uuid,
  "start_date" timestamptz(6) NOT NULL DEFAULT now(),
  "end_date" timestamptz(6),
  "is_active" boolean NOT NULL DEFAULT true,
  "created_at" timestamptz(6) NOT NULL DEFAULT now(),
  "updated_at" timestamptz(6) NOT NULL,
  UNIQUE ("user_id","building_id")
);

CREATE TABLE "apartments" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  "building_id" uuid NOT NULL,
  "code" varchar(30) NOT NULL,
  "floor" integer NOT NULL,
  "area" numeric(10, 2) NOT NULL,
  "bedrooms" integer NOT NULL,
  "status" "ApartmentStatus" NOT NULL DEFAULT 'VACANT',
  "created_at" timestamptz(6) NOT NULL DEFAULT now(),
  "updated_at" timestamptz(6) NOT NULL,
  "deleted_at" timestamptz(6),
  UNIQUE ("building_id","code")
);

CREATE TABLE "apartment_memberships" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  "apartment_id" uuid NOT NULL,
  "user_id" uuid NOT NULL,
  "type" "MembershipType" NOT NULL,
  "status" "MembershipStatus" NOT NULL DEFAULT 'ACTIVE',
  "is_primary" boolean NOT NULL DEFAULT false,
  "start_date" date NOT NULL,
  "end_date" date,
  "created_at" timestamptz(6) NOT NULL DEFAULT now(),
  "updated_at" timestamptz(6) NOT NULL
);

CREATE TABLE "residence_verification_requests" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  "user_id" uuid NOT NULL,
  "apartment_id" uuid NOT NULL,
  "type" "MembershipType" NOT NULL,
  "status" "ResidenceVerificationStatus" NOT NULL DEFAULT 'PENDING',
  "start_date" date NOT NULL,
  "verification_basis" varchar(100),
  "note" text,
  "review_note" text,
  "reviewed_by_id" uuid,
  "reviewed_at" timestamptz(6),
  "created_at" timestamptz(6) NOT NULL DEFAULT now(),
  "updated_at" timestamptz(6) NOT NULL
);

CREATE TABLE "household_members" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  "apartment_id" uuid NOT NULL,
  "created_by_id" uuid NOT NULL,
  "full_name" varchar(150) NOT NULL,
  "date_of_birth" date,
  "phone" varchar(20),
  "relationship" varchar(100) NOT NULL,
  "start_date" date NOT NULL,
  "end_date" date,
  "status" "HouseholdMemberStatus" NOT NULL DEFAULT 'ACTIVE',
  "created_at" timestamptz(6) NOT NULL DEFAULT now(),
  "updated_at" timestamptz(6) NOT NULL
);

CREATE TABLE "housing_listings" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  "apartment_id" uuid NOT NULL,
  "submitted_by_id" uuid NOT NULL,
  "reviewed_by_id" uuid,
  "title" varchar(200) NOT NULL,
  "description" text NOT NULL,
  "transaction_type" "HousingTransactionType" NOT NULL,
  "price" numeric(15, 2) NOT NULL,
  "deposit" numeric(15, 2) NOT NULL DEFAULT 0,
  "available_from" date NOT NULL,
  "image_urls" jsonb,
  "owner_submitted" boolean NOT NULL DEFAULT false,
  "status" "HousingListingStatus" NOT NULL DEFAULT 'PENDING_APPROVAL',
  "review_note" text,
  "reviewed_at" timestamptz(6),
  "closed_at" timestamptz(6),
  "created_at" timestamptz(6) NOT NULL DEFAULT now(),
  "updated_at" timestamptz(6) NOT NULL
);

CREATE TABLE "housing_inquiries" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  "code" varchar(30) NOT NULL UNIQUE,
  "listing_id" uuid NOT NULL,
  "full_name" varchar(150) NOT NULL,
  "phone" varchar(20) NOT NULL,
  "email" varchar(255),
  "message" text,
  "status" "HousingInquiryStatus" NOT NULL DEFAULT 'NEW',
  "handled_by_id" uuid,
  "handled_at" timestamptz(6),
  "staff_note" text,
  "created_at" timestamptz(6) NOT NULL DEFAULT now(),
  "updated_at" timestamptz(6) NOT NULL
);

CREATE TABLE "housing_applications" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  "code" varchar(30) NOT NULL UNIQUE,
  "listing_id" uuid NOT NULL,
  "applicant_id" uuid NOT NULL,
  "preferred_start_date" date NOT NULL,
  "preferred_end_date" date,
  "note" text,
  "status" "HousingApplicationStatus" NOT NULL DEFAULT 'PENDING',
  "reviewed_by_id" uuid,
  "reviewed_at" timestamptz(6),
  "review_note" text,
  "submitted_at" timestamptz(6) NOT NULL DEFAULT now(),
  "updated_at" timestamptz(6) NOT NULL
);

CREATE TABLE "housing_contracts" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  "contract_number" varchar(50) NOT NULL UNIQUE,
  "application_id" uuid NOT NULL UNIQUE,
  "apartment_id" uuid NOT NULL,
  "owner_id" uuid NOT NULL,
  "customer_id" uuid NOT NULL,
  "recorded_by_id" uuid NOT NULL,
  "transaction_type" "HousingTransactionType" NOT NULL,
  "agreed_price" numeric(15, 2) NOT NULL,
  "deposit" numeric(15, 2) NOT NULL DEFAULT 0,
  "signed_at" date NOT NULL,
  "effective_start_date" date NOT NULL,
  "effective_end_date" date,
  "status" "HousingContractStatus" NOT NULL DEFAULT 'SIGNED',
  "note" text,
  "created_at" timestamptz(6) NOT NULL DEFAULT now(),
  "updated_at" timestamptz(6) NOT NULL
);

ALTER TABLE "staff_building_assignments" ADD FOREIGN KEY ("building_id") REFERENCES "buildings" ("id") ON DELETE CASCADE;

CREATE INDEX ON "staff_building_assignments" ("user_id","is_active");

CREATE INDEX ON "staff_building_assignments" ("building_id","is_active");

ALTER TABLE "apartments" ADD FOREIGN KEY ("building_id") REFERENCES "buildings" ("id") ON DELETE RESTRICT;

CREATE INDEX ON "apartments" ("status");

ALTER TABLE "apartment_memberships" ADD FOREIGN KEY ("apartment_id") REFERENCES "apartments" ("id") ON DELETE RESTRICT;

CREATE INDEX ON "apartment_memberships" ("apartment_id","status");

CREATE INDEX ON "apartment_memberships" ("user_id","status");

ALTER TABLE "residence_verification_requests" ADD FOREIGN KEY ("apartment_id") REFERENCES "apartments" ("id") ON DELETE RESTRICT;

CREATE INDEX ON "residence_verification_requests" ("user_id","created_at");

CREATE INDEX ON "residence_verification_requests" ("apartment_id","status");

CREATE INDEX ON "residence_verification_requests" ("status","created_at");

ALTER TABLE "household_members" ADD FOREIGN KEY ("apartment_id") REFERENCES "apartments" ("id") ON DELETE RESTRICT;

CREATE INDEX ON "household_members" ("apartment_id","status");

CREATE INDEX ON "household_members" ("created_by_id");

ALTER TABLE "housing_listings" ADD FOREIGN KEY ("apartment_id") REFERENCES "apartments" ("id") ON DELETE RESTRICT;

CREATE INDEX ON "housing_listings" ("apartment_id","status");

CREATE INDEX ON "housing_listings" ("transaction_type","status");

CREATE INDEX ON "housing_listings" ("submitted_by_id");

ALTER TABLE "housing_inquiries" ADD FOREIGN KEY ("listing_id") REFERENCES "housing_listings" ("id") ON DELETE RESTRICT;

CREATE INDEX ON "housing_inquiries" ("listing_id","status");

CREATE INDEX ON "housing_inquiries" ("status","created_at");

CREATE INDEX ON "housing_inquiries" ("phone");

ALTER TABLE "housing_applications" ADD FOREIGN KEY ("listing_id") REFERENCES "housing_listings" ("id") ON DELETE RESTRICT;

CREATE INDEX ON "housing_applications" ("listing_id","status");

CREATE INDEX ON "housing_applications" ("applicant_id","status");

ALTER TABLE "housing_contracts" ADD FOREIGN KEY ("application_id") REFERENCES "housing_applications" ("id") ON DELETE RESTRICT;

ALTER TABLE "housing_contracts" ADD FOREIGN KEY ("apartment_id") REFERENCES "apartments" ("id") ON DELETE RESTRICT;

CREATE INDEX ON "housing_contracts" ("apartment_id","status");

CREATE INDEX ON "housing_contracts" ("owner_id");

CREATE INDEX ON "housing_contracts" ("customer_id");


CREATE TABLE outbox_events (
 event_id uuid PRIMARY KEY,payload jsonb NOT NULL,created_at timestamptz NOT NULL DEFAULT now(),
 delivered_at timestamptz,attempts integer NOT NULL DEFAULT 0,available_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX outbox_pending ON outbox_events(available_at,created_at) WHERE delivered_at IS NULL;
CREATE TABLE processed_commands (
 operation_id uuid PRIMARY KEY,kind varchar(100) NOT NULL,payload_hash char(64) NOT NULL,
 result jsonb NOT NULL,created_at timestamptz NOT NULL DEFAULT now());
-- Local uniqueness protects the same invariants when commands are retried concurrently.
CREATE UNIQUE INDEX active_membership_person ON apartment_memberships(apartment_id,user_id) WHERE status='ACTIVE';
CREATE UNIQUE INDEX active_representative_type ON apartment_memberships(apartment_id,type) WHERE status='ACTIVE';
CREATE UNIQUE INDEX pending_verification_user ON residence_verification_requests(user_id) WHERE status='PENDING';
CREATE UNIQUE INDEX open_listing_apartment ON housing_listings(apartment_id) WHERE status IN ('PENDING_APPROVAL','AVAILABLE');

