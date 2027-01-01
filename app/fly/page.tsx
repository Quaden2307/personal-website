import type { Metadata, Viewport } from "next";
import SimCanvas from "@/components/sim/SimCanvas";

/* The flying game. Not shown to the world yet, so search engines are asked to leave it alone. */
export const metadata: Metadata = {
  title: "Fly",
  description: "Fly a small plane, a carpet or a dragon among the pillars of Zhangjiajie, down a desert canyon and round a volcano, and race the clock through the rings.",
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
