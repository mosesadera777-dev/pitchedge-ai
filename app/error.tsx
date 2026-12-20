"use client";

import { useEffect } from "react";
import { ErrorState } from "@/src/components/ui/States";
import { reportClientError } from "@/src/lib/client-report";

export default function Error({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error(error);
    reportClientError(error);
  }, [error]);
  return <ErrorState message="An unexpected error occurred while rendering this page." onRetry={reset} />;
}
