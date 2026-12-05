import type { Metadata, Viewport } from "next";
import SimCanvas from "@/components/sim/SimCanvas";

/* The flight simulator. A prototype for now, so search engines are asked to leave it alone. */
export const metadata: Metadata = {
  title: "Fly",
  description: "Fly a small plane through the sandstone pillars of Zhangjiajie.",
  alternates: { canonical: "/fly" },
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  themeColor: "#0c1014",
  colorScheme: "dark",
};

export default function FlyPage() {
  return <SimCanvas />;
}
