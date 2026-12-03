-- ---------------------------------------------------------------------------
-- L-9: the audit hash chain now covers WHO acted, not only the e-mail label.
--
-- actorId cannot be hashed directly: the foreign key blanks it when a user is
-- deleted, which would break the chain. So the trigger copies it into an
-- immutable text column `actorRef` that the foreign key never touches, and
-- hash version 2 covers that column. If a row names an actor but carries no
-- e-mail, the trigger also stores the user's e-mail at write time as the
-- immutable label (actorEmail).
--
-- Boundary: rows written before this migration keep hashVersion = 1 and are
-- verified with the old function, unchanged. Rows written after get
-- hashVersion = 2. The version column is covered by the immutability guard,
-- so it cannot be downgraded later without the hash check noticing.
--
-- L-13: parallel lessons must not multiply the watch-time budget, so the time
-- since the last report is measured per enrollment (not per lesson).
-- ---------------------------------------------------------------------------
ALTER TABLE "AuditLog" ADD COLUMN "actorRef" TEXT,
ADD COLUMN "hashVersion" INTEGER NOT NULL DEFAULT 1;

CREATE OR REPLACE FUNCTION audit_compute_hash_v2(
  prev text, s bigint, i bigint, actor_email text, actor_ref text, act text, etype text,
  eid text, ip text, ua text, meta jsonb, created timestamptz
) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT encode(digest(
    coalesce(prev, '') || '|' || s::text || '|' || i::text || '|' || coalesce(actor_email, '') || '|' ||
    coalesce(actor_ref, '') || '|' ||
    act || '|' || etype || '|' || coalesce(eid, '') || '|' || coalesce(ip, '') || '|' ||
    coalesce(ua, '') || '|' || meta::text || '|' || extract(epoch FROM created)::text,
    'sha256'), 'hex')
$$;

CREATE OR REPLACE FUNCTION audit_chain_insert() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE last_seq bigint; last_hash text;
BEGIN
  PERFORM pg_advisory_xact_lock(727001);
  SELECT seq, hash INTO last_seq, last_hash FROM "AuditLog" WHERE seq IS NOT NULL ORDER BY seq DESC LIMIT 1;
  NEW.seq := coalesce(last_seq, 0) + 1;
  NEW."prevHash" := last_hash;
  NEW."hashVersion" := 2;
  NEW."actorRef" := coalesce(NEW."actorRef", NEW."actorId"::text);
  IF NEW."actorEmail" IS NULL AND NEW."actorId" IS NOT NULL THEN
    SELECT u.email INTO NEW."actorEmail" FROM "User" u WHERE u.id = NEW."actorId";
  END IF;
  NEW.hash := audit_compute_hash_v2(last_hash, NEW.seq, NEW.id, NEW."actorEmail", NEW."actorRef", NEW.action,
                                    NEW."entityType", NEW."entityId", host(NEW."ipAddress"), NEW."userAgent",
                                    NEW.metadata, NEW."createdAt");
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION audit_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'AuditLog rows cannot be deleted';
  END IF;
  IF (NEW.id, NEW.seq, NEW."prevHash", NEW.hash, NEW."hashVersion", NEW."actorRef", NEW."actorEmail", NEW.action,
      NEW."entityType", NEW."entityId", NEW."ipAddress", NEW."userAgent", NEW.metadata, NEW."createdAt")
     IS DISTINCT FROM
     (OLD.id, OLD.seq, OLD."prevHash", OLD.hash, OLD."hashVersion", OLD."actorRef", OLD."actorEmail", OLD.action,
      OLD."entityType", OLD."entityId", OLD."ipAddress", OLD."userAgent", OLD.metadata, OLD."createdAt")
     OR NEW."actorId" IS NOT NULL THEN
    RAISE EXCEPTION 'AuditLog rows cannot be modified';
  END IF;
  RETURN NEW;
END $$;

-- L-13: when the last watch report of any lesson of the enrollment arrived.
ALTER TABLE "Enrollment" ADD COLUMN "lastWatchSignalAt" TIMESTAMPTZ(6);
