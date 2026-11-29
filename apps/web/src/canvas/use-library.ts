"use client";

import { useState } from "react";
import { canvasKit, imageAsset, type CanvasKit, type ImageAsset } from "./asset-types";

export function useLibrary(id: string, initial: CanvasKit) {
  const [kit, setKit] = useState(initial);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState(false);
  const endpoint = `/canvas/${id}/library`;

  async function refresh() {
    const reply = await fetch(endpoint, { cache: "no-store" });
    if (!reply.ok) throw new Error("Canvas library unavailable");
    const next = canvasKit.parse(await reply.json());
    setKit(next);
    return next;
  }

  async function run(operation: () => Promise<void>) {
    setPending(true);
    setError(false);
    try {
      await operation();
    } catch {
      setError(true);
    } finally {
      setPending(false);
    }
  }

  async function pick(
    action: "logo" | "sticker" | "upload",
    insert: (image: ImageAsset) => void,
    input?: string | File,
  ) {
    await run(async () => {
      const form = new FormData();
      form.set("action", action);
      if (input) form.set(typeof input === "string" ? "key" : "file", input);
      const reply = await fetch(endpoint, { method: "POST", body: form });
      if (!reply.ok) throw new Error("Canvas asset unavailable");
      const asset = imageAsset.parse(await reply.json());
      if (action === "upload") setKit((old) => ({ ...old, stickers: [asset, ...old.stickers] }));
      insert(asset);
    });
  }

  async function upload(file: File) {
    await run(async () => {
      const form = new FormData();
      form.set("asset", file);
      const reply = await fetch(`/canvas/${id}/font`, { method: "POST", body: form });
      if (!reply.ok) throw new Error("Canvas font unavailable");
      await refresh();
    });
  }

  return { kit, pending, error, run, refresh, pick, upload };
}
