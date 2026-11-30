"use client";

import { canvasDocumentSchema, type CanvasDocument } from "@ipig/canvas/schema";
import { canvasProvenanceSchema } from "@ipig/canvas/ai-edit";
import type { CanvasMutation } from "@ipig/db/canvas-queries";
import { useCallback, useEffect, useRef, useState } from "react";
import { z } from "zod";

const saveResponse = z.object({ revision: z.uuid(), version: z.number().int().positive() });
const versionResponse = saveResponse.extend({
  document: canvasDocumentSchema,
  versions: z.array(
    z.object({
      number: z.number().int().positive(),
      name: z.string().nullable(),
      updatedAt: z.iso.datetime(),
      provenance: canvasProvenanceSchema.nullable(),
    }),
  ),
});

export type VersionInfo = z.infer<typeof versionResponse>["versions"][number];
type VersionAction =
  { action: "name"; name: string } | { action: "restore"; version: number } | { action: "revert" };
type SaveState = "saved" | "unsaved" | "saving" | "failed" | "conflict";
type History = { past: CanvasDocument[]; current: CanvasDocument; future: CanvasDocument[] };

export function useDesign(initial: {
  id: string;
  document: CanvasDocument;
  revision: string;
  version: number;
  versions: VersionInfo[];
}) {
  const endpoint = `/canvas/${initial.id}/document`;
  const historyRef = useRef<History>({ past: [], current: initial.document, future: [] });
  const lastEdit = useRef<{ key: string; at: number }>(undefined);
  const [history, setHistory] = useState(historyRef.current);
  const savedDocument = useRef(initial.document);
  const serverRevision = useRef(initial.revision);
  const uncertainSave = useRef<Extract<CanvasMutation, { action: "save" }>>(undefined);
  const uncertainVersion = useRef<Exclude<CanvasMutation, { action: "save" }>>(undefined);
  const inFlight = useRef<Promise<boolean>>(null);
  const conflicting = useRef(false);
  const reloading = useRef(false);
  const [state, setState] = useState<SaveState>("saved");
  const [changingVersion, setChangingVersion] = useState(false);
  const [version, setVersion] = useState(initial.version);
  const [versions, setVersions] = useState(initial.versions);

  const showHistory = (next: History) => {
    historyRef.current = next;
    setHistory(next);
  };

  function edit(transform: (document: CanvasDocument) => CanvasDocument, historyKey?: string) {
    if (changingVersion || uncertainVersion.current || conflicting.current) return;
    const { current, past } = historyRef.current;
    const next = transform(current);
    if (current === next) return;
    const at = performance.now();
    const merge = historyKey && lastEdit.current?.key === historyKey && at - lastEdit.current.at < 1200;
    lastEdit.current = historyKey ? { key: historyKey, at } : undefined;
    showHistory({ past: merge ? past : [...past.slice(-49), current], current: next, future: [] });
    if (!conflicting.current) setState("unsaved");
  }

  function travel(direction: "undo" | "redo") {
    if (changingVersion || uncertainVersion.current || conflicting.current) return;
    const { past, current, future } = historyRef.current;
    const next = direction === "undo" ? past.at(-1) : future[0];
    if (!next) return;
    lastEdit.current = undefined;
    showHistory(
      direction === "undo"
        ? { past: past.slice(0, -1), current: next, future: [current, ...future] }
        : { past: [...past, current], current: next, future: future.slice(1) },
    );
    if (!conflicting.current) setState("unsaved");
  }

  const write = useCallback(
    (input: CanvasMutation) => {
      setState("saving");
      if (input.action === "save") uncertainSave.current = input;
      const operation = (async () => {
        try {
          const response = await fetch(endpoint, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(input),
          });
          if (response.status === 409) {
            conflicting.current = true;
            setState("conflict");
            return false;
          }
          if (!response.ok) throw new Error("Canvas write failed");
          const body: unknown = await response.json();
          const snapshot = input.document;
          if (input.action === "save") {
            const result = saveResponse.parse(body);
            serverRevision.current = result.revision;
            savedDocument.current = snapshot;
          } else {
            const result = versionResponse.parse(body);
            serverRevision.current = result.revision;
            savedDocument.current = input.action === "name" ? snapshot : result.document;
            if (input.action !== "name")
              showHistory({ past: [], current: result.document, future: [] });
            setVersion(result.version);
            setVersions(result.versions);
            uncertainVersion.current = undefined;
          }
          uncertainSave.current = undefined;
          setState(savedDocument.current === historyRef.current.current ? "saved" : "unsaved");
          return true;
        } catch {
          setState("failed");
          return false;
        } finally {
          inFlight.current = null;
        }
      })();
      inFlight.current = operation;
      return operation;
    },
    [endpoint],
  );

  const flush = useCallback(async () => {
    if (conflicting.current || uncertainVersion.current) return false;
    for (;;) {
      if (inFlight.current) {
        if (!(await inFlight.current) || uncertainVersion.current) return false;
        continue;
      }
      const document = historyRef.current.current;
      if (document === savedDocument.current && !uncertainSave.current) {
        setState("saved");
        return true;
      }
      const ok = await write(
        uncertainSave.current ?? {
          action: "save",
          document,
          revision: crypto.randomUUID(),
          expectedRevision: serverRevision.current,
        },
      );
      if (!ok) return false;
    }
  }, [write]);

  useEffect(() => {
    if (history.current === savedDocument.current && !uncertainSave.current) {
      if (!conflicting.current && !uncertainVersion.current) setState("saved");
      return;
    }
    const timeout = window.setTimeout(() => {
      void flush();
    }, 650);
    return () => window.clearTimeout(timeout);
  }, [history.current, flush]);

  useEffect(() => {
    function saveOnExit() {
      const document = historyRef.current.current;
      const pending = uncertainSave.current;
      if (
        conflicting.current ||
        uncertainVersion.current ||
        (document === savedDocument.current && !pending)
      )
        return;
      // Retry the same mutation if it already covers the document being saved on exit.
      const input: CanvasMutation =
        pending?.document === document
          ? pending
          : {
              action: "save",
              document,
              revision: crypto.randomUUID(),
              expectedRevision: serverRevision.current,
              pendingRevision: pending?.revision,
            };
      void fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input),
        keepalive: true,
      }).catch(() => {});
    }
    function warnOnExit(event: BeforeUnloadEvent) {
      if (
        reloading.current ||
        (historyRef.current.current === savedDocument.current &&
          !uncertainSave.current &&
          !uncertainVersion.current)
      )
        return;
      event.preventDefault();
      event.returnValue = true;
    }
    window.addEventListener("pagehide", saveOnExit);
    window.addEventListener("beforeunload", warnOnExit);
    return () => {
      window.removeEventListener("pagehide", saveOnExit);
      window.removeEventListener("beforeunload", warnOnExit);
    };
  }, [endpoint]);

  async function changeVersion(action?: VersionAction) {
    if (conflicting.current || changingVersion) return false;
    lastEdit.current = undefined;
    setChangingVersion(true);
    try {
      if (inFlight.current) await inFlight.current;
      if (conflicting.current) return false;
      if (uncertainVersion.current) return await write(uncertainVersion.current);
      if (!action || (uncertainSave.current && !(await flush()))) return false;
      const input = {
        ...action,
        document: historyRef.current.current,
        expectedRevision: serverRevision.current,
        revision: crypto.randomUUID(),
      };
      uncertainVersion.current = input;
      return await write(input);
    } finally {
      setChangingVersion(false);
    }
  }

  return {
    document: history.current,
    edit,
    travel,
    canUndo: history.past.length > 0,
    canRedo: history.future.length > 0,
    state,
    version,
    versions,
    changeVersion,
    busy: changingVersion || Boolean(uncertainVersion.current) || conflicting.current,
    retry: () => (uncertainVersion.current ? changeVersion() : flush()),
    reload: () => {
      reloading.current = true;
      window.location.reload();
    },
    flush,
    flushRevision: async () => (await flush()) ? serverRevision.current : null,
  };
}
