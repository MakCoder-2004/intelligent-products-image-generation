import type { ReactNode } from "react";
import styles from "./workflow-notice.module.css";

export { styles as workflowStyles };

export function workflowStep<const Key extends string>(key: Key, href: string) {
  return { key, href };
}

export function WorkflowNotice({ title, detail, action, warning }: {
  title: string;
  detail: string;
  action?: ReactNode;
  warning?: boolean;
}) {
  return (
    <div className={styles.notice} data-warning={warning || undefined}>
      <div className={styles.copy}>
        <strong>{title}</strong>
        <p>{detail}</p>
      </div>
      {action && <div className={styles.actions}>{action}</div>}
    </div>
  );
}
