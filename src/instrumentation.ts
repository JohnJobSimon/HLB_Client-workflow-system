// Next.js calls onRequestError for every uncaught server-side error — in a
// page, a route handler, or a server action. Routing them through one logger
// means every failure lands in Vercel's log as a parseable line with the route
// and method attached, instead of a bare stack trace.
import { logError } from "@/lib/logger";

export async function onRequestError(
  error: unknown,
  request: { path: string; method: string },
  context: { routerKind: string; routePath: string; renderSource?: string },
) {
  logError("Unhandled server error", error, {
    path: request.path,
    method: request.method,
    routePath: context.routePath,
    renderSource: context.renderSource,
  });
}
