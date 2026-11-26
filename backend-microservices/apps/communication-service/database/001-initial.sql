CREATE TABLE IF NOT EXISTS announcements (
 id uuid PRIMARY KEY,author_id uuid NOT NULL,building_id uuid,title varchar(200) NOT NULL,content text NOT NULL,
 category varchar(30) NOT NULL CHECK(category IN ('GENERAL','MAINTENANCE','BILLING','EVENT','EMERGENCY')),
 priority varchar(20) NOT NULL CHECK(priority IN ('NORMAL','IMPORTANT','URGENT')),
 audience varchar(20) NOT NULL CHECK(audience IN ('ALL','RESIDENTS','MANAGERS')),
 published_at timestamptz,expires_at timestamptz,is_pinned boolean NOT NULL DEFAULT false,is_published boolean NOT NULL DEFAULT false,
 created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now(),
 delivery_revision bigint NOT NULL DEFAULT 1,delivered_revision bigint NOT NULL DEFAULT 0,next_delivery_at timestamptz
);
CREATE INDEX IF NOT EXISTS announcements_visible_idx ON announcements(is_published,audience,published_at);
CREATE INDEX IF NOT EXISTS announcements_building_idx ON announcements(building_id,is_published,published_at);
CREATE INDEX IF NOT EXISTS announcements_delivery_idx ON announcements(next_delivery_at) WHERE next_delivery_at IS NOT NULL;
CREATE TABLE IF NOT EXISTS notifications (
 id uuid PRIMARY KEY,user_id uuid NOT NULL,title varchar(200) NOT NULL,message text NOT NULL,
 type varchar(50) NOT NULL,reference_type varchar(50),reference_id uuid,read_at timestamptz,created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS notifications_user_idx ON notifications(user_id,read_at,created_at DESC);
CREATE INDEX IF NOT EXISTS notifications_announcement_idx ON notifications(reference_id,user_id) WHERE reference_type='announcement';
CREATE TABLE IF NOT EXISTS device_installations (
 id uuid PRIMARY KEY,user_id uuid NOT NULL,firebase_token text NOT NULL UNIQUE,
 platform text NOT NULL CHECK(platform IN ('ANDROID','IOS','WEB')),device_name varchar(150),
 is_active boolean NOT NULL DEFAULT true,last_seen_at timestamptz NOT NULL DEFAULT now(),
 created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS device_installations_user_idx ON device_installations(user_id,is_active);
CREATE TABLE IF NOT EXISTS announcement_read_receipts (
 user_id uuid NOT NULL,announcement_id uuid NOT NULL,read_at timestamptz NOT NULL,
 PRIMARY KEY(user_id,announcement_id)
);
CREATE TABLE IF NOT EXISTS audit_logs (
 id uuid PRIMARY KEY,actor_id uuid NOT NULL,actor_full_name varchar(150),actor_email varchar(255),
 action varchar(20) NOT NULL,resource varchar(100) NOT NULL,target_id varchar(100),path varchar(500) NOT NULL,
 status_code integer NOT NULL,metadata jsonb,ip_address varchar(64),created_at timestamptz NOT NULL DEFAULT now(),
 prepare_hash varchar(64),completion_hash varchar(64)
);
CREATE INDEX IF NOT EXISTS audit_logs_actor_idx ON audit_logs(actor_id,created_at DESC);
CREATE INDEX IF NOT EXISTS audit_logs_resource_idx ON audit_logs(resource,created_at DESC);
CREATE INDEX IF NOT EXISTS audit_logs_created_idx ON audit_logs(created_at DESC);
CREATE TABLE IF NOT EXISTS processed_events (
 event_id uuid PRIMARY KEY,payload_hash varchar(64) NOT NULL,processed_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS push_deliveries (
 notification_id uuid PRIMARY KEY REFERENCES notifications(id) ON DELETE CASCADE,
 state text NOT NULL DEFAULT 'PENDING' CHECK(state IN ('PENDING','DONE','EXPIRED')),
 attempts integer NOT NULL DEFAULT 0,available_at timestamptz NOT NULL DEFAULT now(),
 expires_at timestamptz NOT NULL DEFAULT now()+interval '24 hours',lease_id uuid,lease_until timestamptz,
 handled_device_ids uuid[] NOT NULL DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS push_deliveries_pending_idx ON push_deliveries(available_at) WHERE state='PENDING';
CREATE OR REPLACE FUNCTION homie_notification_read_receipt() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.reference_type='announcement' AND NEW.reference_id IS NOT NULL AND NEW.read_at IS NOT NULL THEN
  INSERT INTO announcement_read_receipts(user_id,announcement_id,read_at)
  VALUES(NEW.user_id,NEW.reference_id,NEW.read_at)
  ON CONFLICT(user_id,announcement_id) DO UPDATE SET read_at=LEAST(announcement_read_receipts.read_at,EXCLUDED.read_at);
 END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS homie_notification_read_receipt ON notifications;
CREATE TRIGGER homie_notification_read_receipt AFTER INSERT OR UPDATE OF read_at ON notifications
FOR EACH ROW EXECUTE FUNCTION homie_notification_read_receipt();
