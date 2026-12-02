import { NextResponse } from "next/server";
import { protectedHandler } from "@/server/http/handler";
import { exportMyData } from "@/modules/privacy";

/** The person's own data as a JSON file. Only ever the session's own. */
export const GET = protectedHandler({}, async ({ user }) => ({
  raw: new NextResponse(JSON.stringify(await exportMyData(user.id), null, 2), {
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Disposition": 'attachment; filename="verilerim.json"',
      "Cache-Control": "private, no-store",
    },
  }),
}));
