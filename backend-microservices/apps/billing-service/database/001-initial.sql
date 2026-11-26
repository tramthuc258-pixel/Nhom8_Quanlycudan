-- Billing owns four financial tables; remote entities are represented by scalar IDs.
DO $$ BEGIN
  CREATE TYPE "MembershipType" AS ENUM ('OWNER','TENANT');
  CREATE TYPE "MembershipStatus" AS ENUM ('ACTIVE','ENDED');
  CREATE TYPE "ServiceRequestStatus" AS ENUM
    ('PENDING','CONFIRMED','IN_PROGRESS','WAITING_RESIDENT','COMPLETED','CANCELLED');
  CREATE TYPE "FeeCalculationType" AS ENUM ('FIXED','BY_AREA','BY_QUANTITY');
  CREATE TYPE "InvoiceStatus" AS ENUM ('DRAFT','UNPAID','PAID','CANCELLED','OVERDUE');
  CREATE TYPE "PaymentMethod" AS ENUM ('CASH','BANK_TRANSFER','VNPAY','OTHER');
  CREATE TYPE "PaymentStatus" AS ENUM ('PENDING','CONFIRMED','CANCELLED');
END $$;

CREATE TABLE fee_types (
  id uuid PRIMARY KEY, code varchar(30) NOT NULL UNIQUE, name varchar(150) NOT NULL,
  description varchar(500), calculation_type "FeeCalculationType" NOT NULL,
  default_unit_price numeric(15,2) NOT NULL, is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL
);
CREATE TABLE invoices (
  id uuid PRIMARY KEY, code varchar(30) NOT NULL UNIQUE,
  apartment_id uuid NOT NULL , payer_id uuid NOT NULL ,
  created_by_id uuid , published_by_id uuid ,
  billing_month date NOT NULL, issued_at timestamptz NOT NULL, published_at timestamptz,
  due_date date NOT NULL, status "InvoiceStatus" NOT NULL DEFAULT 'DRAFT',
  total_amount numeric(15,2) NOT NULL DEFAULT 0, note text, paid_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL,
  UNIQUE (apartment_id, billing_month)
);
CREATE INDEX ON invoices (payer_id, status);
CREATE TABLE invoice_items (
  id uuid PRIMARY KEY, invoice_id uuid NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
  fee_type_id uuid REFERENCES fee_types(id) ON DELETE SET NULL,
  name varchar(150) NOT NULL, quantity numeric(12,2) NOT NULL DEFAULT 1,
  unit_price numeric(15,2) NOT NULL, amount numeric(15,2) NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON invoice_items (invoice_id);
CREATE TABLE payments (
  id uuid PRIMARY KEY, invoice_id uuid NOT NULL REFERENCES invoices(id),
  recorded_by_id uuid NOT NULL , confirmed_by_id uuid ,
  amount numeric(15,2) NOT NULL, method "PaymentMethod" NOT NULL, status "PaymentStatus" NOT NULL DEFAULT 'PENDING',
  transaction_code varchar(100) UNIQUE, proof_url text, note text, paid_at timestamptz, confirmed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL
);
CREATE INDEX ON payments (invoice_id, status);

ALTER TABLE invoice_items ADD COLUMN service_request_id uuid,
 ADD COLUMN active_service_request_id uuid UNIQUE,ADD COLUMN service_request_code varchar(30);
CREATE TABLE outbox_events(event_id uuid PRIMARY KEY,payload jsonb NOT NULL,created_at timestamptz NOT NULL DEFAULT now(),delivered_at timestamptz,attempts integer NOT NULL DEFAULT 0,available_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX outbox_pending ON outbox_events(available_at,created_at) WHERE delivered_at IS NULL;
