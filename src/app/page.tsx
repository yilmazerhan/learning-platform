import { redirect } from "next/navigation";
import { getServerSessionContext } from "@/server/http/request-context";

export default async function Home() {
  const sessionContext = await getServerSessionContext();
  redirect(sessionContext ? "/dashboard" : "/login");
}
