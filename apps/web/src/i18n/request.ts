import { cookies } from "next/headers";
import { hasLocale } from "next-intl";
import { getRequestConfig } from "next-intl/server";
import { defaultLocale, localeCookie, locales } from "./locale";

const loadMessages = {
  ar: () => import("../../messages/ar.json"),
  en: () => import("../../messages/en.json"),
};

export default getRequestConfig(async () => {
  const preferred = (await cookies()).get(localeCookie)?.value;
  const locale = hasLocale(locales, preferred) ? preferred : defaultLocale;

  return { locale, messages: (await loadMessages[locale]()).default };
});
