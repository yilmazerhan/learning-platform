import { jsonSuccess } from "@/server/http/envelope";
import { getAuthMethods } from "@/modules/auth/methods";

/** Public: the login page asks which methods to offer. Reveals nothing beyond that. */
export async function GET() {
  return jsonSuccess(await getAuthMethods());
}
