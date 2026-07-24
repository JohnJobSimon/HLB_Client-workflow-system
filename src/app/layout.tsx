// Root layout — applies global styles to every route.
import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Client Workflow Tracker",
  description: "Internal client assignment workflow and progress tracking",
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
