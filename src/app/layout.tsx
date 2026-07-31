// Root layout — applies global styles and the app's typeface to every route.
//
// Geist replaces the previous `system-ui` stack. That stack meant the app
// rendered in a different typeface on every operating system, so line lengths,
// table column widths and the size of a badge all shifted depending on who was
// looking — the one thing a shared internal tool should not do. next/font
// downloads both faces at build time and self-hosts them, so there is no
// request to Google at runtime and no flash of unstyled text.
//
// Mono is here for exactly one job: the error-page reference id, which is read
// aloud or copied character by character and needs unambiguous digits.
import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";

const geistSans = Geist({ subsets: ["latin"], variable: "--font-geist-sans" });
const geistMono = Geist_Mono({ subsets: ["latin"], variable: "--font-geist-mono" });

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
    <html lang="en" className={`${geistSans.variable} ${geistMono.variable}`}>
      <body>{children}</body>
    </html>
  );
}
