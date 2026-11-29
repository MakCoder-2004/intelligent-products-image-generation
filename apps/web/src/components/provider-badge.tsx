"use client";

import type { CanvasProvenance } from "@ipig/db/canvas-queries";
import { useFormatter, useTranslations } from "next-intl";
import { useEffect, useId, useState } from "react";
import styles from "../app/(studio)/batches/provider-badge.module.css";

// For a clickable card, use as="span" and place the badge beside the card's button.
export function ProviderBadge({
  provenance,
  as: Trigger = "button",
  tabIndex,
}: {
  provenance: CanvasProvenance;
  as?: "button" | "span";
  tabIndex?: number;
}) {
  const { provider, model, estimatedCostUsd, attempts, qc } = provenance;
  const t = useTranslations("ProviderBadge");
  const format = useFormatter();
  const id = useId();
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const visible = (hovered || focused) && !dismissed;

  useEffect(() => {
    if (!visible) return;
    function dismiss(event: KeyboardEvent) {
      if (event.key === "Escape") setDismissed(true);
    }
    window.addEventListener("keydown", dismiss);
    return () => window.removeEventListener("keydown", dismiss);
  }, [visible]);

  return (
    <span
      className={styles.badge}
      onPointerEnter={(event) => {
        if (event.pointerType === "touch") return;
        setHovered(true);
        setDismissed(false);
      }}
      onPointerLeave={() => setHovered(false)}
    >
      <Trigger
        type={Trigger === "button" ? "button" : undefined}
        tabIndex={tabIndex ?? (Trigger === "span" ? 0 : undefined)}
        className={styles.trigger}
        data-provider={provider}
        aria-describedby={id}
        onFocus={() => {
          setFocused(true);
          setDismissed(false);
        }}
        onBlur={() => setFocused(false)}
        onClick={(event) => {
          event.currentTarget.focus();
          setDismissed(false);
        }}
      >
        {t(`providers.${provider}`)}
      </Trigger>
      <span className={styles.tooltip} id={id} role="tooltip" hidden={!visible}>
        <span>
          {t("model")} <bdi>{model ?? t("unavailable")}</bdi>
        </span>
        <span>
          {t("cost")}{" "}
          <bdi dir="ltr">
            {estimatedCostUsd === undefined
              ? t("unavailable")
              : format.number(estimatedCostUsd, {
                  style: "currency",
                  currency: "USD",
                  maximumFractionDigits: 6,
                })}
          </bdi>
        </span>
        <span>
          {t("attempts")}{" "}
          <bdi>{attempts === undefined ? t("unavailable") : format.number(attempts)}</bdi>
        </span>
        <span>
          {t("qc")} {qc ? t(qc.status) : t("pending")}
          {qc?.score !== undefined && (
            <>
              {" "}
              · <bdi>{format.number(qc.score)}</bdi>
            </>
          )}
        </span>
      </span>
    </span>
  );
}
