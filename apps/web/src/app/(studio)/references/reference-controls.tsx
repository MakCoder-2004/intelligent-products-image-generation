"use client";

import { providerIdSchema, type ProviderId } from "@ipig/core";
import { Upload } from "lucide-react";
import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState, type DragEvent } from "react";
import { z } from "zod";
import styles from "./references.module.css";
import {
  referenceFileError,
  referenceImageLimitMb,
  referenceImageTypes,
  uploadErrorSchema,
} from "./upload-file";

const errorResponse = z.object({ error: uploadErrorSchema });

export function ProviderSelect({
  value,
  onChange,
  disabled,
}: {
  value: ProviderId;
  onChange: (value: ProviderId) => void;
  disabled: boolean;
}) {
  const t = useTranslations("References");
  return (
    <select
      className={styles.input}
      data-provider={value}
      aria-label={t("provider")}
      value={value}
      disabled={disabled}
      onChange={(event) => onChange(providerIdSchema.parse(event.currentTarget.value))}
    >
      {providerIdSchema.options.map((provider) => (
        <option key={provider} value={provider}>
          {t(`providers.${provider}`)}
        </option>
      ))}
    </select>
  );
}

export function ReferenceUpload({ brandId, defaultProvider }: { brandId: string; defaultProvider: ProviderId }) {
  const t = useTranslations("References");
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const uploading = useRef(false);
  const hintId = useId();
  const [provider, setProvider] = useState<ProviderId>(defaultProvider);
  const [dragging, setDragging] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number }>();
  const [uploaded, setUploaded] = useState(0);
  const [errors, setErrors] = useState<
    { name: string; reason: z.infer<typeof uploadErrorSchema> }[]
  >([]);

  async function upload(files: File[]) {
    if (!files.length || uploading.current) return;
    uploading.current = true;
    setProgress({ done: 0, total: files.length });
    setUploaded(0);
    setErrors([]);
    const failures: typeof errors = [];
    let done = 0;
    let successful = 0;
    try {
      for (const file of files) {
        let reason = referenceFileError(file);
        if (!reason) {
          const data = new FormData();
          data.set("brandId", brandId);
          data.set("file", file);
          data.set("provider", provider);
          try {
            const response = await fetch("/references/upload", { method: "POST", body: data });
            if (response.ok) successful += 1;
            else {
              const parsed = errorResponse.safeParse(await response.json());
              reason = parsed.success ? parsed.data.error : "uploadFailed";
            }
          } catch {
            reason = "uploadFailed";
          }
        }
        if (reason) failures.push({ name: file.name, reason });
        done += 1;
        setProgress({ done, total: files.length });
      }
    } finally {
      setErrors(failures);
      setUploaded(successful);
      setProgress(undefined);
      uploading.current = false;
      if (successful) router.refresh();
    }
  }

  function onDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setDragging(false);
    void upload(Array.from(event.dataTransfer.files));
  }

  return (
    <div
      className={styles.upload}
      data-dragging={dragging}
      onDragOver={(event) => {
        event.preventDefault();
        setDragging(true);
      }}
      onDragLeave={(event) => {
        if (
          !(event.relatedTarget instanceof Node) ||
          !event.currentTarget.contains(event.relatedTarget)
        )
          setDragging(false);
      }}
      onDrop={onDrop}
    >
      <div className={styles.uploadControls}>
        <ProviderSelect value={provider} onChange={setProvider} disabled={!!progress} />
        <button
          className={`${styles.button} ${styles.primary}`}
          type="button"
          onClick={() => input.current?.click()}
          aria-describedby={hintId}
          disabled={!!progress}
        >
          <Upload className={styles.icon} aria-hidden="true" />
          {t("upload")}
        </button>
        <input
          ref={input}
          type="file"
          accept={referenceImageTypes.join(",")}
          multiple
          hidden
          aria-label={t("upload")}
          onChange={(event) => {
            const files = Array.from(event.currentTarget.files ?? []);
            event.currentTarget.value = "";
            void upload(files);
          }}
        />
      </div>
      <span className={styles.muted} id={hintId}>
        {t("dropHint", { size: referenceImageLimitMb })}
      </span>
      <div aria-live="polite">
        {progress && t("uploadProgress", progress)}
        {!progress && uploaded > 0 && t("uploaded", { count: uploaded })}
      </div>
      {errors.length > 0 && (
        <ul role="alert" className={styles.error}>
          {errors.map(({ name, reason }, index) => (
            <li key={index}>
              <bdi dir="ltr">{name}</bdi>
              {" · "}
              {t(`uploadErrors.${reason}`, { size: referenceImageLimitMb })}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function ReferenceShotFilter({
  active,
  choices,
  polling,
}: {
  active: string;
  choices: { shot: string; href: string }[];
  polling: boolean;
}) {
  const t = useTranslations("References");
  const router = useRouter();
  useEffect(() => {
    if (!polling) return;
    const timer = setInterval(() => router.refresh(), 2000);
    return () => clearInterval(timer);
  }, [polling, router]);

  return (
    <select
      className={`${styles.input} ${styles.filter}`}
      value={active}
      aria-label={t("shotFilter")}
      onChange={(event) => {
        const choice = choices.find(({ shot }) => shot === event.currentTarget.value);
        if (choice) router.push(choice.href);
      }}
    >
      {choices.map(({ shot }) => (
        <option key={shot} value={shot}>
          {shot || t("allShots")}
        </option>
      ))}
    </select>
  );
}
