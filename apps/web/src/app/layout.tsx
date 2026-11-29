import type { ReactNode } from "react";
import { copy } from "./copy";

export const metadata = { title: copy.appTitle };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
