import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Turns off the floating Next.js dev-tools panel in the corner (route info,
  // bundler settings, and its own light/dark preference — which themes that
  // panel only, never the app). It is development-only and never shipped to
  // production, but it sat on top of the UI and read as part of it.
  // Set this back to `true` to get the route/bundler diagnostics while
  // debugging.
  devIndicators: false,
};

export default nextConfig;
