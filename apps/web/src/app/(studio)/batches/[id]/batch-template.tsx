"use client";

import { useTranslations } from "next-intl";
import Link from "next/link";
import { useState } from "react";
import type { ProviderFilter } from "../provider-filter";
import shell from "../../shell.module.css";
import { BulkTemplateDialog } from "../templates/bulk-template-dialog";
import styles from "../templates/templates.module.css";

type Choice = { id: string; name: string };

export function BatchTemplateButton({
  batchId,
  filter,
  choices,
  applications,
  eligible,
}: {
  batchId: string;
  filter: ProviderFilter;
  choices: Choice[];
  applications: Choice[];
  eligible: boolean;
}) {
  const t = useTranslations("Templates");
  const [open, setOpen] = useState(false);

  return (
    <>
      {eligible && (
        <button
          type="button"
          className={shell.language}
          onClick={() => setOpen(true)}
        >
          {t("apply")}
        </button>
      )}
      {applications.length > 0 && (
        <details className={styles.history}>
          <summary>{t("history")}</summary>
          <ul>
            {applications.map(({ id, name }) => (
              <li key={id}>
                <Link href={`/batches/templates/${id}`}>
                  <bdi>{name}</bdi>
                </Link>
              </li>
            ))}
          </ul>
        </details>
      )}
      {open && <BulkTemplateDialog
        choices={choices}
        scope={{ type: "batch", batchId, ...(filter !== "all" && { provider: filter }) }}
        onClose={() => setOpen(false)}
      />}
    </>
  );
}
