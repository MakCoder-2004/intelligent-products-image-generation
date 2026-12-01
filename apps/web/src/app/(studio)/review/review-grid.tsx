"use client";

import type { ReviewDecision } from "@ipig/db/review-input";
import type { ReviewFilters } from "@ipig/db/review-queries";
import { useFormatter, useLocale, useTranslations } from "next-intl";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { memo, useEffect, useLayoutEffect, useOptimistic, useRef, useState, useTransition, type KeyboardEvent, type ReactNode } from "react";
import { ProviderBadge } from "../../../components/provider-badge";
import { WorkflowNotice, workflowStep, workflowStyles } from "../../../components/workflow-notice";
import shell from "../shell.module.css";
import { providerFilters } from "../batches/provider-filter";
import { BulkTemplateDialog, type BulkTemplateScope } from "../batches/templates/bulk-template-dialog";
import { ExportDialog, type ExportDialogTarget } from "../export/export-dialog";
import { decideReview } from "./actions";
import { moveReviewFocus, nextPending, reviewShortcut } from "./keyboard";
import { ReviewInspector } from "./review-inspector";
import { ReviewPicker } from "./review-picker";
import styles from "./review.module.css";
import { useReviewSelection } from "./use-review-selection";
import { refusalKind, type ReviewData, type ReviewItem } from "./view-data";

type Queue = { items: ReviewItem[]; counts: ReviewData["counts"] };
type Picker = { type: "reject" | "regenerate"; item: ReviewItem };
type Result = Awaited<ReturnType<typeof decideReview>>;
const tabs = ["all", "pending", "approved", "rejected"] as const;

function applyDecision(queue: Queue, input: ReviewDecision, filter: ReviewFilters["decision"]): Queue {
  const item = queue.items.find(({ id, attemptId }) => id === input.variantId && attemptId === input.attemptId);
  if (!item) return queue;
  const state = input.action === "approve" ? "approved" : "rejected";
  const counts = { ...queue.counts };
  counts[item.state]--;
  if (input.action === "regenerate") {
    counts.all--;
  } else {
    counts[state]++;
  }
  const visible = input.action !== "regenerate" && (filter === "all" || state === filter);
  return {
    counts,
    items: visible
      ? queue.items.map((row) => row === item ? { ...item, state } : row)
      : queue.items.filter((row) => row !== item),
  };
}

const ReviewCard = memo(function ReviewCard({ item, selected, select, exportSelected, toggleExport }: {
  item: ReviewItem;
  selected: boolean;
  select: (id: string) => void;
  exportSelected?: boolean;
  toggleExport?: (item: ReviewItem) => void;
}) {
  const t = useTranslations("Review");
  const format = useFormatter();
  return (
    <article className={styles.card} data-selected={selected} onFocus={() => select(item.id)}>
      <button
        id={`review-${item.id}`}
        type="button"
        tabIndex={selected ? 0 : -1}
        aria-pressed={selected}
        aria-label={t("card", { sku: item.sku, variant: item.position, state: t(`states.${item.state}`) })}
        className={styles.cardButton}
        onClick={() => select(item.id)}
      >
        <span className={styles.pair}>
          <span>
            <img src={item.resultThumb} alt={t("image.result", { sku: item.sku })} loading="lazy" />
            <small>{t("result")}</small>
          </span>
          <span>
            <img src={item.sourceThumb} alt={t("image.source", { sku: item.sku })} loading="lazy" />
            <small>{t("source")}</small>
          </span>
        </span>
        {item.state !== "pending" && <span className={styles.decision} data-state={item.state} aria-hidden>
          {item.state === "approved" ? "✓" : "✕"}
        </span>}
        <span className={styles.cardMeta}>
          <span><bdi>{item.sku}</bdi><small>{item.category}</small></span>
          {item.qc && <span className={styles.flag} data-qc={item.qc.status}
            title={item.qc.reasons.join("\n")}
            aria-label={t(item.qc.status === "passed" ? "passed" : "flagged")}>
            {item.qc.score === undefined
              ? t(item.qc.status === "passed" ? "passed" : "flagged")
              : format.number(item.qc.score)}
          </span>}
        </span>
        {item.refusal && <span className={styles.cardRefusal}>
          {t(`refusals.${refusalKind(item.refusal)}`)}
        </span>}
      </button>
      <div className={styles.badge}>
        <ProviderBadge as="span" tabIndex={selected ? 0 : -1} provenance={item.provenance} />
      </div>
      {toggleExport && <label className={styles.exportCheckbox}>
        <input type="checkbox" checked={exportSelected} aria-keyshortcuts="X"
          aria-label={t("selectImage", { sku: item.sku, variant: item.position })}
          onChange={() => toggleExport(item)} />
      </label>}
    </article>
  );
});

export function ReviewGrid({ brandId, brandName, initialExportId, latestExportId, templates, filters, batches, categories, items, counts, active, header }: Queue & {
  brandId?: string;
  brandName?: string;
  initialExportId?: string;
  latestExportId?: string;
  templates: { id: string; name: string }[];
  filters: ReviewFilters;
  batches: { id: string; name: string | null; status: string }[];
  categories: { id: string; nameAr: string }[];
  active: boolean;
  header: ReactNode;
}) {
  const t = useTranslations("Review");
  const flow = useTranslations("Workflow");
  const exports = useTranslations("Export");
  const templateMessages = useTranslations("Templates");
  const providers = useTranslations("ProviderBadge");
  const format = useFormatter();
  const locale = useLocale();
  const router = useRouter();
  const [queue, apply] = useOptimistic({ items, counts }, (state, input: ReviewDecision) =>
    applyDecision(state, input, filters.decision),
  );
  const [, startTransition] = useTransition();
  const [selectedId, setSelectedId] = useState<string>();
  const [picker, setPicker] = useState<Picker>();
  const [feedback, setFeedback] = useState<{ result: Result; action: ReviewDecision["action"] }>();
  const grid = useRef<HTMLDivElement>(null);
  const status = useRef<HTMLDivElement>(null);
  const edit = useRef<HTMLAnchorElement>(null);
  const requestedFocus = useRef<string | null | undefined>(undefined);
  const inFlight = useRef(new Set<string>());
  const index = Math.max(0, queue.items.findIndex(({ id }) => id === selectedId));
  const item = queue.items[index];
  const selectable = filters.decision === "approved";
  const hasFilteredResults = queue.items.length > 0;
  const selection = useReviewSelection(selectable ? queue.items : []);
  const [templateScope, setTemplateScope] = useState<BulkTemplateScope>();
  const [exportTarget, setExportTarget] = useState<ExportDialogTarget | undefined>(() =>
    initialExportId ? { id: initialExportId } : undefined);
  const [queuedExportId, setQueuedExportId] = useState<string>();
  const lastExportId = queuedExportId ?? latestExportId;
  const batchId = filters.batch && batches.some(({ id }) => id === filters.batch) ? filters.batch : undefined;
  const rendering = batches.find(({ id, status }) =>
    (!filters.batch || filters.batch === id) && (status === "queued" || status === "running"));
  const waiting = active || !!rendering;
  const filtered = !!(filters.batch || filters.category || filters.provider || filters.qc);
  const emptyStep = !brandId ? workflowStep("brand", "/brands?brand=new")
    : waiting ? workflowStep("waiting", rendering ? `/batches/${rendering.id}` : "/batches")
    : filters.decision === "pending" && queue.counts.approved > 0
      ? workflowStep("done", filterHref({ decision: "approved" }))
    : filtered ? workflowStep("filtered", "/review?decision=all")
    : !queue.counts.all ? workflowStep("new", batches.length ? "/batches" : "/batches/new")
    : workflowStep("other", "/review?decision=all");

  const selectionActions = [{
    id: "export",
    label: exports("selected"),
    run: () => setExportTarget({ scope: { kind: "selection", variantIds: selection.selectedIds } }),
  }, {
    id: "template",
    label: templateMessages("apply"),
    run: () => setTemplateScope({
      type: "selection",
      targets: queue.items.filter(selection.isSelected).map(({ id, attemptId }) => ({ variantId: id, attemptId })),
    }),
  }];

  function showExport(id?: string) {
    const url = new URL(window.location.href);
    if (id) {
      url.searchParams.set("export", id);
    } else {
      url.searchParams.delete("export");
    }
    window.history.replaceState(null, "", url);
    setExportTarget(id ? { id } : undefined);
  }

  useLayoutEffect(() => {
    const target = requestedFocus.current;
    const next = typeof target === "string"
      ? document.getElementById(`review-${target}`)
      : target === null && !item ? status.current : undefined;
    if (next) {
      requestedFocus.current = undefined;
      next.focus();
    } else if (target === null && item && filters.decision !== "pending") {
      requestedFocus.current = undefined;
      document.getElementById(`review-${item.id}`)?.focus();
    } else if (item && document.activeElement === status.current) {
      document.getElementById(`review-${item.id}`)?.focus();
    }
  });

  useEffect(() => {
    if (!waiting) return;
    const interval = window.setInterval(() => {
      if (!document.hidden) router.refresh();
    }, 3_000);
    return () => window.clearInterval(interval);
  }, [waiting, router]);

  function save(input: ReviewDecision) {
    if (!brandId || inFlight.current.has(input.variantId)) return;
    inFlight.current.add(input.variantId);
    const next = nextPending(queue.items, index);
    setPicker(undefined);
    setFeedback(undefined);
    requestedFocus.current = next ?? null;
    setSelectedId(next);
    startTransition(async () => {
      apply(input);
      let result: Result;
      try {
        result = await decideReview(brandId, input);
      } catch {
        result = "saveFailed";
      }
      inFlight.current.delete(input.variantId);
      if (result !== "saved" && inFlight.current.size === 0) {
        requestedFocus.current = input.variantId;
        setSelectedId(input.variantId);
      }
      setFeedback((previous) =>
        result === "saved" && previous && previous.result !== "saved"
          ? previous
          : { result, action: input.action },
      );
    });
  }

  function approve() {
    if (item && item.state !== "approved") {
      save({ action: "approve", variantId: item.id, attemptId: item.attemptId, requestId: crypto.randomUUID() });
    }
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (!item || picker || exportTarget || templateScope || event.defaultPrevented || event.nativeEvent.isComposing) return;
    const target = event.target;
    const typing = target instanceof HTMLElement &&
      (target.isContentEditable || !!target.closest("input, textarea, select"));
    const exportCheckbox = target instanceof HTMLInputElement && target.type === "checkbox";
    const action = reviewShortcut(event, typing && !exportCheckbox);
    if (!action) return;
    if (action === "toggleSelection") {
      if (selectable && !event.repeat) {
        event.preventDefault();
        selection.toggle(item);
      }
      return;
    }
    if (typing) return;
    if (action.startsWith("Arrow")) {
      if (!grid.current?.contains(event.target as Node)) return;
      event.preventDefault();
      const columns = getComputedStyle(grid.current).gridTemplateColumns.split(" ").length;
      const next = queue.items[moveReviewFocus(action, index, queue.items.length, columns, locale === "ar")];
      document.getElementById(`review-${next.id}`)?.focus();
    } else if (!event.repeat && !inFlight.current.has(item.id)) {
      event.preventDefault();
      if (action === "approve") approve();
      if (action === "reject" || (action === "regenerate" && item.canRegenerate)) setPicker({ type: action, item });
      if (action === "edit") edit.current?.click();
    }
  }

  function filterHref(change: Partial<ReviewFilters>) {
    const values = { ...filters, ...change };
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(values)) {
      if (value && !(key === "decision" && value === "pending")) params.set(key, value);
    }
    const query = params.toString();
    return query ? `/review?${query}` : "/review";
  }

  return (
    <div className={styles.workspace} onKeyDown={onKeyDown}>
      <main className={`${shell.main} ${styles.main}`} id="main-content" tabIndex={-1}>
        {header}
        {hasFilteredResults && <WorkflowNotice
          title={flow(selectable ? "review.export.title" : "review.check.title")}
          detail={flow(selectable ? "review.export.detail" : "review.check.detail")} />}
        <div className={styles.filters}>
          <div className={styles.filterBar}>
            <nav className={styles.tabs} aria-label={t("decisionFilter")}>
              {tabs.map((decision) => (
                <Link key={decision} href={filterHref({ decision })} scroll={false}
                  aria-current={filters.decision === decision ? "page" : undefined}>
                  {t(`states.${decision}`)} <small>{format.number(queue.counts[decision])}</small>
                </Link>
              ))}
            </nav>
            <nav className={styles.providers} aria-label={t("provider")}>
              {providerFilters.map((provider) => (
                <Link key={provider} data-provider={provider}
                  href={filterHref({ provider: provider === "all" ? undefined : provider })} scroll={false}
                  aria-current={provider === (filters.provider ?? "all") ? "page" : undefined}>
                  {provider === "all" ? t("allProviders") : providers(`providers.${provider}`)}
                </Link>
              ))}
            </nav>
          </div>
          <div className={styles.filterBar}>
            <label>
              {t("batch")}
              <select value={filters.batch ?? ""} onChange={(event) => router.push(filterHref({ batch: event.target.value || undefined }), { scroll: false })}>
                <option value="">{t("allBatches")}</option>
                {batches.map(({ id, name }) => <option key={id} value={id}>{name ?? t("unnamedBatch")}</option>)}
              </select>
            </label>
            <label>
              {t("category")}
              <select value={filters.category ?? ""} onChange={(event) => router.push(filterHref({ category: event.target.value || undefined }), { scroll: false })}>
                <option value="">{t("allCategories")}</option>
                {categories.map(({ id, nameAr }) => <option key={id} value={id}>{nameAr}</option>)}
              </select>
            </label>
            <label>
              {t("quality")}
              <select value={filters.qc ?? ""} onChange={(event) => {
                const value = event.target.value;
                router.push(filterHref({ qc: value === "passed" || value === "flagged" ? value : undefined }), { scroll: false });
              }}>
                <option value="">{t("allQc")}</option>
                <option value="passed">{t("passed")}</option>
                <option value="flagged">{t("flagged")}</option>
              </select>
            </label>
            <span className={styles.legend}>{t("arrowLegend")}</span>
          </div>
          {brandId && (batchId || selectable || hasFilteredResults || lastExportId) && (
            <div className={styles.exportActions}>
              {selectable && !!queue.items.length && <span aria-live="polite">
                {exports("selectionCount", { count: selection.selectedIds.length })}
              </span>}
              {batchId && <button type="button" onClick={() => setExportTarget({ scope: { kind: "batch", batchId } })}>
                {exports("batch")}
              </button>}
              {selectable && selectionActions.map(({ id, label, run }) => (
                <button key={id} type="button" aria-haspopup="dialog" onClick={run}
                  disabled={!selection.selectedIds.length}>{label}</button>
              ))}
              {hasFilteredResults && <button type="button" aria-haspopup="dialog"
                onClick={() => setTemplateScope({ type: "filtered", filters })}>
                {templateMessages("applyFiltered")}
              </button>}
              {lastExportId && <button type="button" onClick={() => showExport(lastExportId)}>{exports("viewStatus")}</button>}
              {lastExportId && <Link href="/export">{exports("history")}</Link>}
            </div>
          )}
        </div>
        <div aria-live="polite" className={styles.feedback}>
          {feedback?.result === "saved" && <span>{t(`saved.${feedback.action}`)}</span>}
          {feedback && feedback.result !== "saved" && <p role="alert">{t(`errors.${feedback.result}`)}</p>}
        </div>
        {!queue.items.length && (
          <div ref={status} tabIndex={-1}>
            <WorkflowNotice title={flow(`review.${emptyStep.key}.title`)}
              detail={flow(`review.${emptyStep.key}.detail`)}
              action={<Link href={emptyStep.href} className={workflowStyles.action}>
                {flow(`review.${emptyStep.key}.action`)}
              </Link>} />
          </div>
        )}
        <div ref={grid} className={styles.grid} role="group" aria-label={t("queue")}>
          {queue.items.map((entry) => <ReviewCard key={entry.id} item={entry} selected={entry === item}
            select={setSelectedId} exportSelected={selection.isSelected(entry)} toggleExport={selectable ? selection.toggle : undefined} />)}
        </div>
        {item && (
          <div className={styles.toolbar} role="group" aria-label={t("actions")}>
            <span><bdi>{item.sku}</bdi></span>
            <button type="button" onClick={() => setPicker({ type: "reject", item })} aria-keyshortcuts="R">
              {t("reject")} <kbd aria-hidden>{t("keys.reject")}</kbd>
            </button>
            <button type="button" onClick={() => setPicker({ type: "regenerate", item })}
              disabled={!item.canRegenerate} title={!item.canRegenerate ? t("errors.regenerationUnavailable") : undefined}
              aria-keyshortcuts="G">
              {t("regenerate")} <kbd aria-hidden>{t("keys.regenerate")}</kbd>
            </button>
            <a href={item.canvasHref} ref={edit} aria-keyshortcuts="E">
              {t("edit")} <kbd aria-hidden>{t("keys.edit")}</kbd>
            </a>
            <button type="button" className={styles.primary} disabled={item.state === "approved"} onClick={approve} aria-keyshortcuts="A">
              {t(item.state === "approved" ? "states.approved" : "approve")}
              {item.state !== "approved" && <> <kbd aria-hidden>{t("keys.approve")}</kbd></>}
            </button>
          </div>
        )}
      </main>
      {item && <ReviewInspector key={item.attemptId} item={item} index={index} total={queue.items.length} />}
      {picker && <ReviewPicker type={picker.type} item={picker.item} save={save} close={() => {
        requestedFocus.current = picker.item.id;
        setPicker(undefined);
      }} />}
      {brandId && exportTarget && <ExportDialog key={"id" in exportTarget ? exportTarget.id : "preview"}
        brandId={brandId} brandName={brandName} target={exportTarget}
        onQueued={(id) => { setQueuedExportId(id); showExport(id); }} onClose={() => showExport()} />}
      {templateScope && <BulkTemplateDialog choices={templates} scope={templateScope}
        onClose={() => setTemplateScope(undefined)} />}
    </div>
  );
}
