"use client";

import { regenerationOptionSchema, rejectionReasonSchema, type ReviewDecision } from "@ipig/db/review-input";
import { useFormatter, useTranslations } from "next-intl";
import { useId, useLayoutEffect, useRef, useState } from "react";
import { pickerShortcut } from "./keyboard";
import styles from "./review.module.css";
import type { ReviewItem } from "./view-data";

type Choice = Exclude<ReviewDecision, { action: "approve" }>;
type Picker = Choice["action"];

export function ReviewPicker({ type, item, close, save }: {
  type: Picker;
  item: ReviewItem;
  close: () => void;
  save: (input: Choice) => void;
}) {
  const t = useTranslations("Review");
  const format = useFormatter();
  const titleId = useId();
  const unavailableId = useId();
  const noteErrorId = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const form = useRef<HTMLFormElement>(null);
  const [index, setIndex] = useState<number>();
  const [note, setNote] = useState("");
  const [noteError, setNoteError] = useState(false);
  const options = type === "reject" ? rejectionReasonSchema.options : regenerationOptionSchema.options;
  const unavailable = type === "regenerate" && !item.differentReference;
  const noteRequired = type === "reject" && index !== undefined && options[index] === "other";
  const title = type === "reject" ? t("rejectTitle") : t("regenerateTitle");

  useLayoutEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  return (
    <dialog
      ref={dialog}
      className={styles.dialog}
      aria-labelledby={titleId}
      onCancel={(event) => { event.preventDefault(); close(); }}
      onKeyDown={(event) => {
        const target = event.target;
        if (event.altKey || event.ctrlKey || event.metaKey) return;
        const typing = target instanceof HTMLInputElement && target.type !== "radio";
        const arabicDigit = "٠١٢٣٤٥٦٧٨٩".indexOf(event.key);
        const key = arabicDigit < 0 ? event.key : String(arabicDigit);
        const choice = pickerShortcut(key, options.length, typing);
        if (choice !== undefined) {
          event.preventDefault();
          if (unavailable && choice === 1) {
            setIndex(undefined);
            return;
          }
          setIndex(choice);
          form.current?.querySelectorAll<HTMLInputElement>('input[type="radio"]')[choice]?.focus();
        }
        if (event.key === "Enter" && !(target instanceof HTMLButtonElement)) {
          event.preventDefault();
          form.current?.requestSubmit();
        }
      }}
    >
      <h2 id={titleId}>{title}</h2>
      <form ref={form} onSubmit={(event) => {
        event.preventDefault();
        if (index === undefined) return;
        const target = { variantId: item.id, attemptId: item.attemptId, requestId: crypto.randomUUID() };
        if (type === "reject") {
          const reason = rejectionReasonSchema.options[index];
          if (noteRequired && !note.trim()) {
            setNoteError(true);
            form.current?.querySelector<HTMLInputElement>("input[type=text]")?.focus();
            return;
          }
          save({ ...target, action: type, reason, ...(noteRequired && { note: note.trim() }) });
        } else {
          save({ ...target, action: type, option: regenerationOptionSchema.options[index] });
        }
      }}>
        <fieldset aria-labelledby={titleId}>
          {options.map((option, position) => {
            const disabled = unavailable && position === 1;
            return (
              <label key={option} className={styles.choice}>
                <input type="radio" name="review-choice" value={option} checked={index === position}
                  disabled={disabled} aria-describedby={disabled ? unavailableId : undefined}
                  onChange={() => setIndex(position)} />
                <span>{t(`choices.${option}`)}</span>
                <kbd>{format.number(position + 1)}</kbd>
              </label>
            );
          })}
        </fieldset>
        {unavailable && <p id={unavailableId}>{t("errors.noDifferentReference")}</p>}
        {noteRequired && (
          <label className={styles.note}>
            {t("note")}
            <input type="text" aria-required maxLength={240} value={note}
              aria-invalid={noteError} aria-describedby={noteError ? noteErrorId : undefined}
              onChange={(event) => {
                setNoteError(false);
                setNote(event.currentTarget.value);
              }} />
            {noteError && <span id={noteErrorId} role="alert">{t("errors.note")}</span>}
          </label>
        )}
        <div className={styles.dialogActions}>
          <button type="button" onClick={close}>{t("cancel")} <kbd>{t("keys.escape")}</kbd></button>
          <button type="submit" className={styles.primary} disabled={index === undefined}>
            {t(type)} <kbd>{t("keys.enter")}</kbd>
          </button>
        </div>
      </form>
    </dialog>
  );
}
