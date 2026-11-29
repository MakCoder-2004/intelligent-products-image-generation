"use server";

import { refresh } from "next/cache";
import { cookies } from "next/headers";
import { hasLocale } from "next-intl";
import { localeCookie, locales, type Locale } from "./locale";

export async function setLocale(locale: Locale) {
  if (!hasLocale(locales, locale)) return;

  (await cookies()).set(localeCookie, locale, {
    httpOnly: true,
    maxAge: 365 * 24 * 60 * 60,
    path: "/",
    sameSite: "lax",
  });
  refresh();
}
