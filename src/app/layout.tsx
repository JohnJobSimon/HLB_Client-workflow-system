// Root layout — applies global styles to every route.
import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Client Workflow Tracker",
  description: "Internal client assignment workflow and progress tracking",
  // Third and last statement of the same instruction, alongside robots.ts and
  // the X-Robots-Tag header in next.config.ts. This one is the meta tag, which
  // is what a crawler that already has the HTML in hand reads.
  robots: { index: false, follow: false },
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
