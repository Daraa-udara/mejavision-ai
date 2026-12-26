import type { Metadata } from "next";
import ConnectConsole from "@/components/connect/ConnectConsole";

export const metadata: Metadata = {
  title: "MejaVision Connect — Interactive Restaurant & Phone Demo",
  description:
    "Tap your phone and watch the restaurant respond. Join as a customer, dispatch a waiter, or approve a service recovery in real time or on one screen.",
};

export default function ConnectPage() {
  return <ConnectConsole />;
}
