import type { Metadata } from "next";
import type { ReactNode } from "react";

// Private area: never indexed, never cached, never in the sitemap or the nav.
export const metadata: Metadata = {
  title: "Portal",
  robots: { index: false, follow: false, nocache: true, googleBot: { index: false, follow: false } },
};

export default function PortalLayout({ children }: { children: ReactNode }) {
  return <div className="min-h-[70vh] bg-background">{children}</div>;
}
