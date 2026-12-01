import { z } from "zod";
import { NotFoundError, protectedHandler } from "@/server/http/handler";
import { compareVersions } from "@/modules/catalog";

const uuid = z.string().uuid();
/** A missing id means "use the default"; a malformed one is simply not found. */
function version(value: string | null): string | undefined {
  if (value === null) return undefined;
  const parsed = uuid.safeParse(value);
  if (!parsed.success) throw new NotFoundError();
  return parsed.data;
}

/** `?from=&to=` (version ids); defaults to the live version against the current draft. */
export const GET = protectedHandler(
  { permission: "COURSE_VIEW" },
  async ({ authz, params, request }) => {
    const q = request.nextUrl.searchParams;
    return {
      data: await compareVersions(
        authz,
        params.id,
        version(q.get("from")),
        version(q.get("to")),
      ),
    };
  },
);
