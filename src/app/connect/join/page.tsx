import type { Metadata } from "next";
import MobileJoinClient from "@/components/connect/MobileJoinClient";

export const metadata: Metadata = {
  title: "Join Table — MejaVision Connect",
  description:
    "Join a live MejaVision Connect simulated restaurant room as a customer, waiter, or manager.",
};

export default function ConnectJoinPage() {
  return <MobileJoinClient />;
}
