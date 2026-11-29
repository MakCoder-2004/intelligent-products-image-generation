"use client";

import {
  ChartColumn,
  Image,
  Layers,
  LayoutGrid,
  ListFilter,
  Package,
  Palette,
  Settings,
  SquareCheck,
} from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import styles from "./shell.module.css";

const groups = [
  [
    { page: "overview", href: "/", Icon: LayoutGrid },
    { page: "products", href: "/products", Icon: Package },
    { page: "batches", href: "/batches", Icon: Layers },
    { page: "review", href: "/review", Icon: SquareCheck },
  ],
  [
    { page: "references", href: "/references", Icon: Image },
    { page: "brands", href: "/brands", Icon: Palette },
    { page: "categories", href: "/categories", Icon: ListFilter },
    { page: "spend", href: "/spend", Icon: ChartColumn },
  ],
  [{ page: "settings", href: "/settings", Icon: Settings }],
] as const;

export function NavigationRail() {
  const shell = useTranslations("Shell");
  const pages = useTranslations("Pages");
  const pathname = usePathname();

  return (
    <nav className={styles.rail} aria-label={shell("navigation")}>
      <Link className={styles.logo} href="/" aria-label={shell("home")} title={shell("home")}>
        <svg className={styles.railIcon} viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <circle cx="12" cy="12" r="8" stroke="currentColor" strokeWidth="2" />
          <circle className={styles.logoDot} cx="12" cy="12" r="3.5" />
        </svg>
      </Link>

      {groups.map((group) => (
        <ul className={styles.navGroup} key={group[0].page}>
          {group.map(({ page, href, Icon }) => {
            const title = pages(`${page}.title`);
            const active = pathname === href || (href !== "/" && pathname.startsWith(`${href}/`));

            return (
              <li key={page}>
                <Link
                  className={styles.navLink}
                  href={href}
                  aria-label={title}
                  aria-current={active ? "page" : undefined}
                  title={title}
                >
                  <Icon className={styles.railIcon} aria-hidden="true" strokeWidth={1.8} />
                </Link>
              </li>
            );
          })}
        </ul>
      ))}
    </nav>
  );
}
