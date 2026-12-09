import { notFound } from "next/navigation";
import EvalRunner from "./EvalRunner";

// Developer-only accuracy scorecard. Not part of the product build.
export default function EvalPage() {
  if (process.env.NODE_ENV === "production") notFound();
  return <EvalRunner />;
}
