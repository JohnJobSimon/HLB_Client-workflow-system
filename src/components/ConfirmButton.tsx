"use client";

// A submit button that asks first. A client island only because a confirmation
// has to happen in the browser, before the form posts.
//
// Used for the two destructive steps — moving something to the trash and
// purging it — because both are easy to hit by accident and the second cannot
// be undone. Everything else in the app submits straight away.
import { Button } from "./ui";

export function ConfirmButton({
  message,
  children,
  variant = "secondary",
}: {
  message: string;
  children: React.ReactNode;
  variant?: "primary" | "secondary" | "ghost";
}) {
  return (
    <Button
      type="submit"
      variant={variant}
      onClick={(event) => {
        if (!window.confirm(message)) {
          event.preventDefault();
        }
      }}
    >
      {children}
    </Button>
  );
}
