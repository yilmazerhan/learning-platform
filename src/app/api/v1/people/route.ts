import { protectedHandler } from "@/server/http/handler";
import { searchPeople } from "@/modules/catalog";

/** `?q=` (2+ characters). For picking a co-instructor; needs COURSE_EDIT, not user-administration rights. */
export const GET = protectedHandler(
  { permission: "COURSE_EDIT" },
  async ({ request }) => ({
    data: await searchPeople(request.nextUrl.searchParams.get("q") ?? ""),
  }),
);
