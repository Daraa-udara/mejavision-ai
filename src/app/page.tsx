import LandingPage from "@/components/LandingPage";

// Server Component entry: never call next/dynamic(..., { ssr: false }) here.
export default function HomePage() {
  return <LandingPage />;
}
