import { protectedHandler } from "@/server/http/handler";
import { searchPeople } from "@/modules/catalog";

/** `?q=` (2+ characters, 10 results at most). For picking a co-instructor; finds only people who could be added (COURSE_EDIT holders). Rate limited so it cannot be used to walk the directory. */
export const GET = protectedHandler(
  { permission: "COURSE_EDIT", rateLimit: { bucket: "people", max: 30 } },
  async ({ request }) => ({
    data: await searchPeople(request.nextUrl.searchParams.get("q") ?? ""),
  }),
);
