import { ChevronDown } from "lucide-react";
import type { ComponentProps } from "react";
import styles from "./dropdown.module.css";

export function Dropdown({ className, children, dir, ...props }: ComponentProps<"select">) {
  return (
    <span className={styles.dropdown} dir={dir}>
      <select {...props} className={[styles.control, className].filter(Boolean).join(" ")}>
        {children}
      </select>
      <ChevronDown className={styles.chevron} aria-hidden="true" />
    </span>
  );
}
