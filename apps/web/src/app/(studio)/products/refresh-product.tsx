"use client";

import { useRouter } from "next/navigation";
import { useEffect, useTransition } from "react";

// Wait for each refresh to settle before scheduling the next one; a long list can take more than one tick to render.
export function RefreshProduct({ queued }: { queued: boolean }) {
  const router = useRouter();
  const [refreshing, startRefresh] = useTransition();
  useEffect(() => {
    if (!queued || refreshing) return;
    const timer = window.setTimeout(() => startRefresh(() => router.refresh()), 2000);
    return () => window.clearTimeout(timer);
  }, [queued, refreshing, router]);
  return null;
}
