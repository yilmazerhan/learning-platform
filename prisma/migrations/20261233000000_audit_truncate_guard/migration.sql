-- The row-level guard (audit_immutable) does not fire for TRUNCATE. Close that
-- path with a statement-level trigger and by revoking the privilege from the
-- table owner (the application role) and from PUBLIC. The owner can still
-- re-GRANT itself or DROP the trigger; the real boundary is a separate
-- migrator role (SECURITY.md), this removes the one-line bypass.
CREATE OR REPLACE FUNCTION audit_no_truncate() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'AuditLog cannot be truncated';
END $$;

CREATE TRIGGER audit_truncate_guard BEFORE TRUNCATE ON "AuditLog"
  FOR EACH STATEMENT EXECUTE FUNCTION audit_no_truncate();

REVOKE TRUNCATE ON TABLE "AuditLog" FROM PUBLIC;
DO $$
BEGIN
  EXECUTE format('REVOKE TRUNCATE ON TABLE "AuditLog" FROM %I', current_user);
END $$;
