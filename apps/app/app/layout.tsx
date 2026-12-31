import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { webOrigins } from "../../../packages/cloud/src/origins";
import "@drawbridge/workbench/styles.css";

const { appOrigin, cloudOrigin } = webOrigins(process.env);

export const metadata: Metadata = {
  title: "Drawbridge",
  icons: { icon: "/runtime/bridge.svg" },
  other: { "drawbridge-app": appOrigin, "drawbridge-cloud": cloudOrigin },
};

export const viewport: Viewport = { width: "device-width", initialScale: 1, viewportFit: "cover" };

export default function RootLayout({ children }: { children: ReactNode }) {
  return <html lang="en"><body>{children}</body></html>;
}
