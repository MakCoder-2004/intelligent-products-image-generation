"use client";

import { isHidden, type CanvasLayer } from "@ipig/canvas/schema";
import {
  ArrowDown,
  ArrowUp,
  Diamond,
  Eye,
  EyeOff,
  GripVertical,
  Group,
  Image as ImageIcon,
  LockKeyhole,
  LockKeyholeOpen,
  Type,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { useRef } from "react";
import styles from "./editor.module.css";
import { containsLock } from "./layer-actions";

export function LayerPanel({
  layers,
  selected,
  onSelect,
  onReorder,
  onAccess,
  original,
  disabled,
}: {
  layers: CanvasLayer[];
  selected: ReadonlySet<string>;
  onSelect: (id: string, extend?: boolean) => void;
  onReorder: (id: string, target: string) => void;
  onAccess: (id: string, patch: { locked?: boolean; hidden?: boolean; visible?: boolean }) => void;
  original: "originalImage" | "generatedImage";
  disabled: boolean;
}) {
  const t = useTranslations("Canvas");
  const c = useTranslations("Canvas.content");
  const dragged = useRef<string>(undefined);
  function list(items: CanvasLayer[], blocked = false) {
    const rows = [...items].reverse();
    return (
      <ul className={styles.layerList}>
        {rows.map((item, index) => {
          const Icon =
            item.type === "text"
              ? Type
              : item.type === "group"
                ? Group
                : "key" in item
                  ? ImageIcon
                  : Diamond;
          const locked = item.locked;
          const hidden = isHidden(item);
          const editable = !disabled && !blocked;
          const move = editable && !containsLock(item);
          const VisibilityIcon = hidden ? EyeOff : Eye;
          const LockIcon = locked ? LockKeyhole : LockKeyholeOpen;
          return (
            <li key={item.id}>
              <div
                className={styles.layerRow}
                onDragOver={(event) => {
                  if (editable && rows.some((row) => row.id === dragged.current))
                    event.preventDefault();
                }}
                onDrop={(event) => {
                  event.preventDefault();
                  if (editable && dragged.current) onReorder(dragged.current, item.id);
                  dragged.current = undefined;
                }}
              >
                <span
                  className={styles.grip}
                  draggable={move}
                  onDragStart={(event) => {
                    dragged.current = item.id;
                    event.dataTransfer.effectAllowed = "move";
                    event.dataTransfer.setData("text/plain", item.id);
                  }}
                  onDragEnd={() => {
                    dragged.current = undefined;
                  }}
                  aria-hidden="true"
                >
                  <GripVertical />
                </span>
                <button
                  type="button"
                  className={styles.layer}
                  aria-pressed={selected.has(item.id)}
                  disabled={!editable}
                  onClick={(event) =>
                    onSelect(item.id, event.shiftKey || event.metaKey || event.ctrlKey)
                  }
                >
                  <span className={styles.layerIcon}>
                    <Icon aria-hidden="true" />
                  </span>
                  <bdi className={styles.layerName}>
                    {item.name ||
                      (item.type === "text" && item.text) ||
                      (item.type === "group" ? c("group") : t(`layerTypes.${item.type}`))}
                  </bdi>
                </button>
                <button
                  type="button"
                  className={styles.layerControl}
                  disabled={!editable}
                  aria-label={c(hidden ? "showLayer" : "hideLayer")}
                  title={c(hidden ? "showLayer" : "hideLayer")}
                  onClick={() => onAccess(item.id, { visible: true, hidden: !hidden })}
                >
                  <VisibilityIcon aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className={styles.layerControl}
                  disabled={!editable}
                  aria-label={c(locked ? "unlockLayer" : "lockLayer")}
                  title={c(locked ? "unlockLayer" : "lockLayer")}
                  onClick={() => onAccess(item.id, { locked: !locked })}
                >
                  <LockIcon aria-hidden="true" />
                </button>
              </div>
              {selected.has(item.id) && move && rows.length > 1 && (
                <div className={styles.reorder}>
                  <button
                    type="button"
                    className={styles.layerControl}
                    aria-label={c("moveUp")}
                    title={c("moveUp")}
                    disabled={!index}
                    onClick={() => onReorder(item.id, rows[index - 1].id)}
                  >
                    <ArrowUp aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    className={styles.layerControl}
                    aria-label={c("moveDown")}
                    title={c("moveDown")}
                    disabled={index === rows.length - 1}
                    onClick={() => onReorder(item.id, rows[index + 1].id)}
                  >
                    <ArrowDown aria-hidden="true" />
                  </button>
                </div>
              )}
              {item.type === "group" && list(item.children, blocked || hidden || locked)}
            </li>
          );
        })}
      </ul>
    );
  }
  return (
    <section className={styles.layerPanel}>
      <h2>{t("layers")}</h2>
      {list(layers)}
      <div className={styles.layer}>
        <span className={styles.layerIcon}>
          <ImageIcon aria-hidden="true" />
        </span>
        <span className={styles.layerName}>{t(original)}</span>
        <span className={styles.layerMeta}>
          <LockKeyhole aria-hidden="true" />
          {t("locked")}
        </span>
      </div>
    </section>
  );
}
