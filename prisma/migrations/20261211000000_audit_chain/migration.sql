
-- AlterTable
ALTER TABLE "AuditLog" ADD COLUMN     "hash" TEXT,
ADD COLUMN     "prevHash" TEXT,
ADD COLUMN     "seq" BIGINT;

-- CreateIndex
CREATE UNIQUE INDEX "AuditLog_seq_key" ON "AuditLog"("seq");

-- ---------------------------------------------------------------------------
-- Tamper-evident audit trail. Every row carries the hash of the previous one;
-- a trigger computes it under a lock, so no writer (application, script or
-- hand-typed SQL) can skip it. actorId is left out of the hash because the
-- foreign key sets it to NULL when a user is deleted.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION audit_compute_hash(
  prev text, s bigint, i bigint, actor_email text, act text, etype text,
  eid text, ip text, ua text, meta jsonb, created timestamptz
) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT encode(digest(
    coalesce(prev, '') || '|' || s::text || '|' || i::text || '|' || coalesce(actor_email, '') || '|' ||
    act || '|' || etype || '|' || coalesce(eid, '') || '|' || coalesce(ip, '') || '|' ||
    coalesce(ua, '') || '|' || meta::text || '|' || extract(epoch FROM created)::text,
    'sha256'), 'hex')
$$;

-- Chain the rows that already exist, in id order.
DO $$
DECLARE r RECORD; last_hash text := NULL; n bigint := 0; h text;
BEGIN
  FOR r IN SELECT * FROM "AuditLog" ORDER BY id LOOP
    n := n + 1;
    h := audit_compute_hash(last_hash, n, r.id, r."actorEmail", r.action, r."entityType",
                            r."entityId", host(r."ipAddress"), r."userAgent", r.metadata, r."createdAt");
    UPDATE "AuditLog" SET seq = n, "prevHash" = last_hash, hash = h WHERE id = r.id;
    last_hash := h;
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION audit_chain_insert() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE last_seq bigint; last_hash text;
BEGIN
  PERFORM pg_advisory_xact_lock(727001);
  SELECT seq, hash INTO last_seq, last_hash FROM "AuditLog" WHERE seq IS NOT NULL ORDER BY seq DESC LIMIT 1;
  NEW.seq := coalesce(last_seq, 0) + 1;
  NEW."prevHash" := last_hash;
  NEW.hash := audit_compute_hash(last_hash, NEW.seq, NEW.id, NEW."actorEmail", NEW.action, NEW."entityType",
                                 NEW."entityId", host(NEW."ipAddress"), NEW."userAgent", NEW.metadata, NEW."createdAt");
  RETURN NEW;
END $$;

CREATE TRIGGER audit_chain_before_insert BEFORE INSERT ON "AuditLog"
  FOR EACH ROW EXECUTE FUNCTION audit_chain_insert();

-- Rows are never rewritten or removed. The one allowed change is the foreign
-- key blanking actorId when the user row is deleted.
CREATE OR REPLACE FUNCTION audit_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'AuditLog rows cannot be deleted';
  END IF;
  IF (NEW.id, NEW.seq, NEW."prevHash", NEW.hash, NEW."actorEmail", NEW.action, NEW."entityType", NEW."entityId",
      NEW."ipAddress", NEW."userAgent", NEW.metadata, NEW."createdAt")
     IS DISTINCT FROM
     (OLD.id, OLD.seq, OLD."prevHash", OLD.hash, OLD."actorEmail", OLD.action, OLD."entityType", OLD."entityId",
      OLD."ipAddress", OLD."userAgent", OLD.metadata, OLD."createdAt")
     OR NEW."actorId" IS NOT NULL THEN
    RAISE EXCEPTION 'AuditLog rows cannot be modified';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER audit_immutable_guard BEFORE UPDATE OR DELETE ON "AuditLog"
  FOR EACH ROW EXECUTE FUNCTION audit_immutable();
