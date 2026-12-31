import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import "@drawbridge/workbench/styles.css";

export const metadata: Metadata = {
  title: "Drawbridge",
  icons: { icon: "/runtime/bridge.svg" },
};

export const viewport: Viewport = { width: "device-width", initialScale: 1, viewportFit: "cover" };

export default function RootLayout({ children }: { children: ReactNode }) {
  return <html lang="en"><body>{children}</body></html>;
}
