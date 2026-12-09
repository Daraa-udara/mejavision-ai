import DioramaClientWrapper from "@/components/three/DioramaClientWrapper";

// Server Component entry: never call next/dynamic(..., { ssr: false }) here.
export default function HomePage() {
  return <DioramaClientWrapper />;
}
