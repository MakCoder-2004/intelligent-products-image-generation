"use client";

import {
  canvasEditStatusSchema,
  type CanvasEditRequest,
  type CanvasEditStatus,
} from "@ipig/canvas/ai-edit";
import { useEffect, useEffectEvent, useRef, useState } from "react";

type JobInput = CanvasEditRequest extends infer Request
  ? Request extends CanvasEditRequest
    ? Omit<Request, "id" | "revision">
    : never
  : never;

export function useCanvasEdit(
  id: string,
  initial: CanvasEditStatus | null,
  flush: () => Promise<string | null>,
  reload: () => void,
) {
  const [status, setStatus] = useState(initial);
  const [requestError, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const submitLock = useRef(false);
  const pendingRequest = useRef<CanvasEditRequest>(null);
  const endpoint = `/canvas/${id}/ai-edit`;
  const onComplete = useEffectEvent(reload);
  const queuedId = status?.status === "queued" ? status.id : null;

  useEffect(() => {
    if (!queuedId) return;
    const controller = new AbortController();
    let timeout: number | undefined;
    let failures = 0;
    async function poll() {
      try {
        const response = await fetch(`${endpoint}?id=${queuedId}`, {
          signal: controller.signal,
          cache: "no-store",
        });
        if (!response.ok) throw new Error("Canvas edit status is unavailable");
        const next = canvasEditStatusSchema.parse(await response.json());
        failures = 0;
        if (controller.signal.aborted) return;
        setError(null);
        if (next.status === "completed") {
          onComplete();
          return;
        }
        setStatus(next);
        if (next.status === "failed") return;
      } catch {
        if (controller.signal.aborted) return;
        if (++failures >= 3) setError("request");
      }
      timeout = window.setTimeout(poll, failures ? 2500 : 900);
    }
    timeout = window.setTimeout(poll, 600);
    return () => {
      controller.abort();
      window.clearTimeout(timeout);
    };
  }, [endpoint, queuedId]);

  async function submit(input: JobInput) {
    if (submitLock.current || queuedId) return;
    submitLock.current = true;
    setSubmitting(true);
    setError(null);
    setStatus(null);
    try {
      const revision = await flush();
      if (!revision) throw new Error("Canvas save failed");
      const previous = pendingRequest.current;
      const candidate = { ...input, revision, id: previous?.id ?? crypto.randomUUID() };
      const payload =
        previous && JSON.stringify(previous) !== JSON.stringify(candidate)
          ? { ...candidate, id: crypto.randomUUID() }
          : candidate;
      pendingRequest.current = payload;
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!response.ok) {
        if (response.status < 500) pendingRequest.current = null;
        setError(response.status === 409 ? "conflict" : "request");
        return;
      }
      const next = canvasEditStatusSchema.parse(await response.json());
      pendingRequest.current = null;
      setStatus(next);
      if (next.status === "completed") reload();
    } catch {
      setError("request");
    } finally {
      submitLock.current = false;
      setSubmitting(false);
    }
  }

  return { status, requestError, busy: submitting || !!queuedId, submit };
}
