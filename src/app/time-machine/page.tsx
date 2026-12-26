import type { Metadata } from "next";
import TimeMachineStudio from "@/components/time-machine/TimeMachineStudio";

export const metadata: Metadata = {
  title: "MejaVision Time Machine — Rewind a Shift, Change One Decision",
  description:
    "Replay a completed simulated dinner shift, rewind to a genuine decision point, test alternative operational moves, and find the last second an intervention could have worked.",
};

export default function TimeMachinePage() {
  return <TimeMachineStudio />;
}
