// Last-resort boundary: catches errors thrown by the root layout itself, which
// the per-segment error.tsx sits inside and therefore cannot handle. It replaces
// the whole document, so it has to render <html> and <body> and cannot rely on
// anything the layout would normally provide.
"use client";

export default function GlobalError({ error }: { error: Error & { digest?: string } }) {
  return (
    <html lang="en">
      <body className="flex min-h-screen items-center justify-center bg-canvas p-6">
        <div className="max-w-sm text-center">
          <h1 className="text-base font-semibold text-ink">The app failed to load</h1>
          <p className="mt-1 text-sm text-ink-muted">
            Please reload the page. If it keeps happening, report the reference below.
          </p>
          {error.digest && (
            <p className="mt-3 font-mono text-xs text-ink-subtle">Reference: {error.digest}</p>
          )}
        </div>
      </body>
    </html>
  );
}
