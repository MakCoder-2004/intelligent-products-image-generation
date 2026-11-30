import { Geist, Geist_Mono, IBM_Plex_Sans_Arabic } from "next/font/google";
import Script from "next/script";
import { NextIntlClientProvider } from "next-intl";
import { getLocale, getTranslations } from "next-intl/server";
import type { ReactNode } from "react";
import "../styles/tokens.css";
import "../styles/global.css";

const geist = Geist({
  subsets: ["latin"],
  variable: "--next-font-geist",
  adjustFontFallback: false,
});
const geistMono = Geist_Mono({
  subsets: ["latin"],
  variable: "--next-font-geist-mono",
  preload: false,
});
const plexArabic = IBM_Plex_Sans_Arabic({
  subsets: ["arabic"],
  weight: ["400", "500", "600"],
  variable: "--next-font-plex-arabic",
  adjustFontFallback: false,
});

export async function generateMetadata() {
  const t = await getTranslations("App");
  return { title: t("title") };
}

export default async function RootLayout({ children }: { children: ReactNode }) {
  const locale = await getLocale();

  return (
    <html
      lang={locale}
      dir={locale === "ar" ? "rtl" : "ltr"}
      className={`${geist.variable} ${geistMono.variable} ${plexArabic.variable}`}
    >
      <body>
        <NextIntlClientProvider>{children}</NextIntlClientProvider>
        {process.env.NODE_ENV === "development" && (
          <Script id="colorzilla-hydration" strategy="beforeInteractive">{`
            (() => {
              const body = document.body;
              if (!body) return;

              const marker = "cz-shortcut-listen";
              const clearMarker = () => body.removeAttribute(marker);
              clearMarker();

              if (document.readyState !== "complete") {
                const observer = new MutationObserver(clearMarker);
                observer.observe(body, { attributes: true, attributeFilter: [marker] });
                window.addEventListener("load", () => observer.disconnect(), { once: true });
              }
            })();
          `}</Script>
        )}
      </body>
    </html>
  );
}
