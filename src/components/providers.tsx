"use client";

import { useState, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { TweetLookupError } from "@/lib/tweet-lookup";
import { RetweeterDiscoveryError } from "@/lib/retweeters";

/**
 * Client-side data loading for the whole app (plan.md: "All data loading on
 * the page is client-side, using TanStack React Query"). Every page query
 * goes through this provider; components never fetch on the server.
 */
export function Providers({ children }: { children: ReactNode }) {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: 60_000,
            // Don't burn API credits retrying a lookup that will never pass
            // (bad ID, deleted tweet, private account). Transient failures
            // (network, 5xx, rate limit) get one retry.
            retry: (failureCount, error) => {
              if (failureCount >= 1) return false;
              if (error instanceof TweetLookupError || error instanceof RetweeterDiscoveryError) {
                return error.kind === "rate_limited" || error.kind === "unavailable";
              }
              return false;
            },
            refetchOnWindowFocus: false,
          },
        },
      }),
  );

  return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
}
