"use client";

import { useRouter } from "next/navigation";
import { useEffect, useTransition } from "react";

export function RefreshBatch({ active }: { active: boolean }) {
  const router = useRouter();
  const [refreshing, startRefresh] = useTransition();
  useEffect(() => {
    if (!active || refreshing) return;
    const timer = window.setTimeout(() => startRefresh(() => router.refresh()), 2000);
    return () => window.clearTimeout(timer);
  }, [active, refreshing, router]);
  return null;
}
