// The opposite of what a public product wants: nothing here should ever be
// indexed. This is an internal tool whose URLs contain a firm's client list,
// and every page behind sign-in would 302 to /login for a crawler anyway — but
// the login page itself is reachable, and a search result advertising a login
// form for a named firm is an invitation to try passwords against it.
//
// This file is one of two halves. It is only advisory, and only for crawlers
// that ask: the `X-Robots-Tag: noindex, nofollow` header in next.config.ts is
// sent on every response and is the one that binds.
import type { MetadataRoute } from "next";

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [{ userAgent: "*", disallow: "/" }],
  };
}
