import type { Metadata } from "next";
import { isGoogleAuthConfigured, sanitizeCallbackUrl } from "@/lib/auth";
import LoginView from "@/components/LoginView";

export const metadata: Metadata = {
  title: "Sign In · MejaVision AI Dashboard",
  description: "Sign in with your Google account to access the MejaVision AI Operations Command Center, Analytics, and Staff View.",
};

export const dynamic = "force-dynamic";

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ callbackUrl?: string; error?: string }>;
}) {
  const params = await searchParams;
  const callbackUrl = sanitizeCallbackUrl(params.callbackUrl, "/dashboard");
  const error = params.error ?? null;
  const googleConfigured = isGoogleAuthConfigured();

  return (
    <LoginView
      callbackUrl={callbackUrl}
      errorCode={error}
      googleConfigured={googleConfigured}
    />
  );
}
