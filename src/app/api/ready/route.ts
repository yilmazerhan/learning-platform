import { NextResponse, type NextRequest } from "next/server";
import { loadAuthorizedUser } from "@/modules/authorization";
import { getClientIp, getSessionContext } from "@/server/http/request-context";
import {
  checkDatabase,
  checkStorage,
  checkWorker,
  checkEmail,
} from "@/server/health";

/**
 * Dependency readiness — ARCHITECTURE.md §9 ("database, storage
 * writability, worker heartbeat, SMTP configuration presence"),
 * DEPLOYMENT.md §8/§12 ("`/api/ready` reports storage unhealthy" is the
 * documented troubleshooting entry for a non-writable `STORAGE_PATH`).
 * Used after a deploy/migration to gate traffic, unlike `/api/health`'s
 * pure liveness check.
 *
 * Only `database`/`storage` gate the `ready` boolean and status code: both
 * are hard blockers for the web app itself. `worker` and `email` run in a
 * *separate* container (DEPLOYMENT.md §2) — surfaced here for the same
 * at-a-glance visibility the admin dashboard's health tiles give, but a
 * stalled worker or unconfigured SMTP delays background jobs, it doesn't
 * make the web tier unable to serve a request.
 *
 * The probe is unauthenticated, so an anonymous caller only learns the
 * overall `status` (and the HTTP code). The per-dependency details (disk
 * space, worker heartbeat, SMTP configuration) are for a caller on the
 * loopback address (an operator's `curl` on the server, through nginx or
 * not) or a signed-in user who may view background jobs (`JOB_VIEW`).
 */
const LOOPBACK = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);

async function mayReadDetails(request: NextRequest): Promise<boolean> {
  const ip = getClientIp(request);
  if (ip && LOOPBACK.has(ip)) return true;
  const session = await getSessionContext(request);
  if (!session) return false;
  const authz = await loadAuthorizedUser(session.user.id);
  return authz.permissions.has("JOB_VIEW");
}

export async function GET(request: NextRequest) {
  const [database, storage, worker, email] = await Promise.all([
    checkDatabase(),
    checkStorage(),
    checkWorker(),
    checkEmail(),
  ]);
  const checks = { database, storage, worker, email };
  const ready = database.status !== "down" && storage.status !== "down";

  const status = ready ? "ready" : "not_ready";
  return NextResponse.json(
    (await mayReadDetails(request)) ? { status, checks } : { status },
    { status: ready ? 200 : 503 },
  );
}
