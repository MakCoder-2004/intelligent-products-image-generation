"use client";

import type { ExportScope } from "@ipig/core";
import { Download, X } from "lucide-react";
import { useTranslations } from "next-intl";
import Link from "next/link";
import { useEffect, useId, useRef, useState, useTransition } from "react";
import { previewExport, queueExport, readExport } from "./actions";
import styles from "./export.module.css";

export type ExportDialogTarget = { scope: ExportScope } | { id: string };
type Summary = Awaited<ReturnType<typeof previewExport>>;
type Progress = Awaited<ReturnType<typeof readExport>>;

export function ExportDialog({ brandId, brandName, target, onQueued, onClose }: {
  brandId: string;
  brandName?: string;
  target: ExportDialogTarget;
  onQueued: (id: string) => void;
  onClose: () => void;
}) {
  const t = useTranslations("Export");
  const titleId = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const requestId = useRef<string>(null);
  const [summary, setSummary] = useState<Summary>();
  const [progress, setProgress] = useState<Progress>();
  const [error, setError] = useState<"unavailable" | "startFailed" | "empty">();
  const [submitting, startTransition] = useTransition();
  const scope = "scope" in target ? target.scope : undefined;
  const id = "id" in target ? target.id : undefined;

  useEffect(() => {
    const node = dialog.current;
    node?.showModal();
    return () => node?.close();
  }, []);

  useEffect(() => {
    let stopped = false;
    let timer: number | undefined;
    async function refresh() {
      try {
        if (id) {
          const result = await readExport(brandId, id);
          if (stopped) return;
          setProgress(result);
          if (!result) setError("unavailable");
          if (result?.status === "queued" || result?.status === "running") {
            timer = window.setTimeout(refresh, 1_500);
          }
        } else if (scope) {
          const result = await previewExport(brandId, scope);
          if (stopped) return;
          setSummary(result);
          if (!result) setError("unavailable");
        }
      } catch {
        if (stopped) return;
        if (id) {
          timer = window.setTimeout(refresh, 3_000);
        } else {
          setError("unavailable");
        }
      }
    }
    void refresh();
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
  }, [brandId, id, scope]);

  function build() {
    const request = progress?.rebuild ?? (scope && { scope, options: { content: "original" } });
    if (!request || submitting) return;
    const id = requestId.current ??= crypto.randomUUID();
    setError(undefined);
    startTransition(async () => {
      try {
        if (await queueExport(brandId, { id, ...request })) onQueued(id);
        else setError("empty");
      } catch {
        setError("startFailed");
      }
    });
  }

  const active = progress?.status === "queued" || progress?.status === "running";
  const errorMessage = error ?? (progress?.status === "failed" ? progress.error ?? "failed" : undefined);
  return (
    <dialog ref={dialog} className={styles.dialog} aria-labelledby={titleId}
      onCancel={(event) => { event.preventDefault(); if (!submitting) onClose(); }}>
      <header className={styles.header}>
        <div>
          <h2 id={titleId}>{t("title")}</h2>
          {(summary?.batch || brandName) && <span className={styles.muted}>
            {summary?.batch && <><bdi>{summary.batch}</bdi>{brandName && " · "}</>}
            {brandName && <bdi>{brandName}</bdi>}
          </span>}
        </div>
        <button className={styles.close} type="button" aria-label={t("close")} disabled={submitting} onClick={onClose}>
          <X aria-hidden />
        </button>
      </header>
      <div className={styles.body}>
        {!summary && !progress && !errorMessage && <p role="status">{t("loading")}</p>}
        {scope && summary && <>
          <div className={styles.summary}>
            {!!summary.thumbnails.length && <div className={styles.thumbnails} aria-hidden>
              {summary.thumbnails.map((url, index) => <img key={index} src={url} alt="" />)}
            </div>}
            <div>
              <strong>{t("summary", { count: summary.count, products: summary.productCount })}</strong>
              {summary.pending > 0 && <p className={styles.muted}>{t("pending", { count: summary.pending })}</p>}
            </div>
            {scope.kind === "batch" && summary.pending > 0 &&
              <Link href={`/review?batch=${scope.batchId}`} onClick={onClose}>{t("review")}</Link>}
          </div>
          <fieldset className={styles.version}>
            <legend>{t("version")}</legend>
            <label>
              <input type="radio" name="version" checked readOnly />
              <span><strong>{t("original")}</strong><span className={styles.muted}>{t("originalDescription")}</span></span>
            </label>
          </fieldset>
          <div className={styles.options}>
            <label>{t("fileNames")}<input type="text" readOnly value="{SKU}_{variant}_4x5.jpg" dir="ltr" /></label>
            <label>{t("folders")}<input type="text" readOnly value={t("flat")} /></label>
          </div>
          <p className={styles.muted}>{t("includesCsv")}</p>
        </>}
        {active && progress && (
          <div className={styles.progress}>
            <p role="status">{progress.status === "queued"
              ? t("queued") : t("running", { done: progress.done, total: progress.total })}</p>
            <progress aria-label={t("progress")} max={progress.total || 1} value={progress.done} />
          </div>
        )}
        {progress?.status === "ready" && <p role="status">{t("ready", { count: progress.itemCount })}</p>}
        {errorMessage && <p className={styles.error} role="alert">{t(`errors.${errorMessage}`)}</p>}
        {summary?.count === 0 && !errorMessage && <p role="status">{t("errors.empty")}</p>}
      </div>
      <footer className={styles.footer}>
        <span className={styles.muted}>{t("format")}</span>
        <button type="button" className={styles.secondary} onClick={onClose} disabled={submitting}>
          {id ? t("close") : t("cancel")}
        </button>
        {scope && <button className={styles.primary} type="button" disabled={!summary?.count || submitting}
          onClick={build}>
          <Download aria-hidden />{t(submitting ? "starting" : "build")}
        </button>}
        {progress?.rebuild && <button className={styles.primary} type="button" disabled={submitting}
          onClick={build}>
          <Download aria-hidden />{t(submitting ? "starting" : "rebuild")}
        </button>}
        {progress?.status === "ready" && <a className={styles.primary} href={`/export/${id}/download`}>
          <Download aria-hidden />{t("download")}
        </a>}
      </footer>
    </dialog>
  );
}
