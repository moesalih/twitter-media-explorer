"use client";

import { useEffect } from "react";
import { CircleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";

/**
 * Route-segment error boundary (plan step 11): an unexpected render
 * failure anywhere on the page shows a recoverable message instead of a
 * blank screen. API failures don't reach here — the fetch flows already
 * surface them inline with retry buttons — this catches the rest.
 */
export default function Error({
  error,
  retry,
}: {
  error: Error & { digest?: string };
  retry: () => void;
}) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-2xl flex-col justify-center px-4 py-10 sm:px-6">
      <Card>
        <CardContent className="flex flex-col items-start gap-3 pt-4 sm:flex-row sm:items-center">
          <p role="alert" className="flex flex-1 items-start gap-1.5 text-sm text-destructive">
            <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
            <span>Something went wrong while loading this page. Try again.</span>
          </p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-11 shrink-0 sm:h-7"
            onClick={() => retry()}
          >
            Try again
          </Button>
        </CardContent>
      </Card>
    </main>
  );
}
