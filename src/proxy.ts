// Refreshes the Supabase session cookie on every request and gates access.
// Next.js 16 renamed the "middleware" convention to "proxy".
import { type NextRequest } from "next/server";
import { updateSession } from "./lib/supabase/middleware";

export async function proxy(request: NextRequest) {
  return updateSession(request);
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
