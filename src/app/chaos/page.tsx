import type { Metadata } from "next";
import ChaosArena from "@/components/chaos/ChaosArena";

export const metadata: Metadata = {
  title: "Chaos Mode — MejaVision AI",
  description:
    "Interactive restaurant crisis simulator. Inject a dinner rush crisis, decide how to respond with MejaVision Copilot, and compare one simulated hour of service in 30 seconds.",
};

export default function ChaosPage() {
  return <ChaosArena />;
}
