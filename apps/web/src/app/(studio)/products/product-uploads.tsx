"use client";

import { providerIdSchema, type ProviderId } from "@ipig/core";
import { ImageIcon, Upload } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useId, useRef, useState, type ReactNode } from "react";
import styles from "./products.module.css";
import { maxProductPhotoBytes } from "./upload-limits";

type UploadError = "invalidPhoto" | "uploadFailed" | "brandChanged";
type UploadEntry = {
  id: string;
  file: File;
  provider: ProviderId;
  percent: number;
  status: "waiting" | "uploading" | "uploaded" | UploadError;
};

async function filesFromEntry(entry: FileSystemEntry): Promise<File[]> {
  if (entry.isFile) {
    const file = await new Promise<File>((resolve, reject) =>
      (entry as FileSystemFileEntry).file(resolve, reject),
    );
    return [file];
  }
  if (!entry.isDirectory) return [];
  const reader = (entry as FileSystemDirectoryEntry).createReader();
  const files: File[] = [];
  for (;;) {
    const batch = await new Promise<FileSystemEntry[]>((resolve, reject) =>
      reader.readEntries(resolve, reject),
    );
    if (batch.length === 0) return files;
    for (const child of batch) files.push(...(await filesFromEntry(child)));
  }
}

function droppedFiles(data: DataTransfer) {
  const entries = Array.from(data.items)
    .map((item) => item.webkitGetAsEntry?.())
    .filter((entry) => entry != null);
  return entries.length
    ? Promise.all(entries.map(filesFromEntry)).then((files) => files.flat())
    : Promise.resolve(Array.from(data.files));
}

async function sendPhoto(
  brandId: string,
  entry: UploadEntry,
  onProgress: (percent: number) => void,
): Promise<"uploaded" | UploadError> {
  if (entry.file.size === 0 || entry.file.size > maxProductPhotoBytes)
    return "invalidPhoto";

  const form = new FormData();
  form.set("brandId", brandId);
  form.set("productId", entry.id);
  form.set("provider", entry.provider);
  form.set("photo", entry.file);

  function attempt() {
    return new Promise<"uploaded" | UploadError | "timedOut">((resolve) => {
      const xhr = new XMLHttpRequest();
      xhr.open("POST", "/products/upload");
      xhr.upload.onprogress = (event) => {
        if (event.lengthComputable) onProgress(Math.floor((event.loaded / event.total) * 100));
      };
      xhr.onload = () => {
        if (xhr.status === 201) resolve("uploaded");
        else if (xhr.status === 400 || xhr.status === 413) resolve("invalidPhoto");
        else if (xhr.status === 409) resolve("brandChanged");
        else resolve("uploadFailed");
      };
      xhr.onerror = xhr.onabort = () => resolve("uploadFailed");
      xhr.ontimeout = () => resolve("timedOut");
      xhr.timeout = 120_000;
      xhr.send(form);
    });
  }

  const status = await attempt();
  if (status !== "timedOut") return status;

  // The first request may already have queued analysis. Reuse its product ID on retry.
  onProgress(0);
  const retryStatus = await attempt();
  return retryStatus === "timedOut" ? "uploadFailed" : retryStatus;
}

export function ProductUploads({ brandId, header, defaultProvider }: { brandId: string; header: ReactNode; defaultProvider: ProviderId }) {
  const t = useTranslations("Products");
  const flow = useTranslations("Workflow");
  const format = useFormatter();
  const router = useRouter();
  const field = useRef<HTMLInputElement>(null);
  const fieldId = useId();
  const active = useRef(false);
  const [provider, setProvider] = useState<ProviderId>(defaultProvider);
  const [busy, setBusy] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [readFailed, setReadFailed] = useState(false);
  const [entries, setEntries] = useState<UploadEntry[]>([]);

  function replaceEntry(id: string, patch: Partial<UploadEntry>) {
    setEntries((previous) =>
      previous.map((entry) => (entry.id === id ? { ...entry, ...patch } : entry)),
    );
  }

  async function runUploads(photos: UploadEntry[]) {
    let cursor = 0;
    async function uploadNext() {
      while (cursor < photos.length) {
        const entry = photos[cursor++];
        replaceEntry(entry.id, { percent: 0, status: "uploading" });
        const status = await sendPhoto(brandId, entry, (percent) =>
          replaceEntry(entry.id, { percent }),
        ).catch(() => "uploadFailed" as const);
        replaceEntry(entry.id, { status, ...(status === "uploaded" && { percent: 100 }) });
      }
    }
    await Promise.all(Array.from({ length: Math.min(4, photos.length) }, uploadNext));
    router.refresh();
  }

  async function upload(load: () => Promise<File[]>) {
    if (active.current) return;
    active.current = true;
    setBusy(true);
    setReadFailed(false);
    try {
      const files = await load();
      const photos = files.map((file): UploadEntry => ({
        file,
        id: crypto.randomUUID(),
        provider,
        percent: 0,
        status: "waiting",
      }));
      if (photos.length) {
        setEntries(photos);
        await runUploads(photos);
      }
    } catch {
      setReadFailed(true);
    } finally {
      active.current = false;
      setBusy(false);
    }
  }

  async function retry(entry: UploadEntry) {
    if (active.current) return;
    active.current = true;
    setBusy(true);
    try {
      await runUploads([entry]);
    } finally {
      active.current = false;
      setBusy(false);
    }
  }

  const uploaded = entries.filter(({ status }) => status === "uploaded").length;
  const errors = entries.filter(
    ({ status }) =>
      status === "uploadFailed" || status === "invalidPhoto" || status === "brandChanged",
  ).length;
  const singleUpload = !busy && entries.length === 1 && entries[0].status === "uploaded" ? entries[0] : undefined;
  const percent = entries.length
    ? entries.reduce((sum, entry) => sum + entry.percent, 0) / entries.length
    : 0;
  const summary = busy
    ? t("uploading", { current: uploaded + errors, total: entries.length })
    : entries.length
      ? t("uploadResults", { uploaded, errors })
      : t("uploadProgress");

  return (
    <>
      <div className={styles.header}>
        {header}
        <button
          type="button"
          className={`${styles.button} ${styles.primary}`}
          disabled={busy}
          onClick={() => field.current?.click()}
        >
          <Upload className={styles.icon} aria-hidden="true" /> {t("upload")}
        </button>
      </div>
      <div className={styles.uploadGrid}>
        <label
          className={styles.dropzone}
          data-dragging={dragging}
          data-disabled={busy}
          htmlFor={fieldId}
          onDragOver={(event) => {
            event.preventDefault();
            if (!busy) setDragging(true);
          }}
          onDragLeave={(event) => {
            if (
              !(event.relatedTarget instanceof Node) ||
              !event.currentTarget.contains(event.relatedTarget)
            )
              setDragging(false);
          }}
          onDrop={(event) => {
            event.preventDefault();
            setDragging(false);
            void upload(() => droppedFiles(event.dataTransfer));
          }}
        >
          <input
            ref={field}
            id={fieldId}
            className={styles.srOnly}
            type="file"
            accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp"
            multiple
            disabled={busy}
            aria-label={t("upload")}
            onChange={({ target }) => {
              const files = Array.from(target.files ?? []);
              target.value = "";
              void upload(() => Promise.resolve(files));
            }}
          />
          <span className={styles.dropIcon}>
            <ImageIcon className={styles.icon} aria-hidden="true" />
          </span>
          <span>
            <strong>{t("dropPhotos")}</strong>
            <span className={styles.hint}>{t("uploadHint")}</span>
          </span>
        </label>
        <div className={styles.uploadStatus}>
          {entries.length > 0 && <>
            <strong role="status">{summary}</strong>
            <progress max={100} value={percent} aria-label={t("uploadProgress")} />
          </>}
          {singleUpload && <Link href={`/products/${singleUpload.id}`}>{flow("products.openUpload")}</Link>}
          <label className={styles.provider} data-provider={provider}>
            <span>{t("visionProvider")}</span>
            <select
              className={styles.input}
              value={provider}
              disabled={busy}
              onChange={({ target }) => setProvider(providerIdSchema.parse(target.value))}
            >
              {providerIdSchema.options.map((id) => (
                <option key={id} value={id}>
                  {t(`providers.${id}`)}
                </option>
              ))}
            </select>
          </label>
        </div>
      </div>
      {readFailed && (
        <p className={styles.error} role="alert">
          {t("readFailed")}
        </p>
      )}
      {entries.length > 0 && (
        <details className={styles.uploadDetails} open={busy || errors > 0 || undefined}>
          <summary>{t("fileProgress")}</summary>
          <ul>
            {entries.map((entry) => (
              <li key={entry.id}>
                <bdi dir="ltr" className={styles.sku}>
                  {entry.file.name}
                </bdi>
                <progress
                  max={100}
                  value={entry.percent}
                  aria-label={t("progressFor", { filename: entry.file.name })}
                />
                <span className={styles.hint}>
                  {entry.status === "uploading"
                    ? entry.percent === 100
                      ? t("finishing")
                      : format.number(entry.percent / 100, { style: "percent" })
                    : t(entry.status)}
                </span>
                {entry.status === "uploadFailed" && (
                  <button
                    type="button"
                    className={`${styles.button} ${styles.compact}`}
                    disabled={busy}
                    onClick={() => void retry(entry)}
                  >
                    {t("retryUpload")}
                  </button>
                )}
                {entry.status === "uploaded" && !singleUpload && <Link href={`/products/${entry.id}`}>
                  {flow("products.openUpload")}
                </Link>}
              </li>
            ))}
          </ul>
        </details>
      )}
    </>
  );
}
