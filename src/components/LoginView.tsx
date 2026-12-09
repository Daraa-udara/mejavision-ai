"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { motion } from "framer-motion";
import {
  AlertCircle,
  BarChart3,
  Bot,
  Camera,
  Check,
  Copy,
  KeyRound,
  Lock,
  ShieldCheck,
  Smartphone,
} from "lucide-react";
import GoogleSignInButton from "./GoogleSignInButton";

const ERROR_MESSAGES: Record<string, { title: string; body: string }> = {
  access_denied: {
    title: "Google sign-in was cancelled",
    body: "You declined the Google sign-in prompt. Click Continue with Google whenever you are ready to try again.",
  },
  invalid_state: {
    title: "Sign-in session expired",
    body: "Your OAuth verification state expired or didn't match. Please start the Google sign-in again.",
  },
  token_exchange_failed: {
    title: "Could not verify Google credentials",
    body: "Google rejected the authorization exchange. Check that your GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, and Authorized Redirect URI match.",
  },
  profile_fetch_failed: {
    title: "Could not load Google profile",
    body: "Signed in with Google, but fetching your basic profile failed. Please try again.",
  },
  profile_incomplete: {
    title: "Incomplete Google profile",
    body: "Google did not return an email address for this account. Please choose another Google account.",
  },
  not_configured: {
    title: "Google OAuth environment variables required",
    body: "Add GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET to .env.local (or your host environment) to enable Google sign-in.",
  },
  oauth_failed: {
    title: "Google sign-in failed",
    body: "Something interrupted the Google OAuth flow. Please try again.",
  },
};

const WORKSPACE_MODULES = [
  {
    icon: Camera,
    title: "Edge Vision Command Center",
    desc: "Switch between 2D Rush Simulator, Demo CCTV, Local Video Upload, and Live Webcam with 0 frames uploaded.",
  },
  {
    icon: Bot,
    title: "AI Cashflow Supervisor & HITL Copilot",
    desc: "Detect low-yield overtime tables, quantify live IDR opportunity cost, and approve actions in one tap.",
  },
  {
    icon: BarChart3,
    title: "Economic Impact & SLA Analytics",
    desc: "Compare Manual vs. MejaVision AI turnover, SLA compliance, and projected monthly IDR revenue uplift.",
  },
  {
    icon: Smartphone,
    title: "Synced Staff Runner Queue",
    desc: "Real-time BroadcastChannel dispatch for URGENT SLA tables, dirty resets, and manager-approved upsells.",
  },
];

export default function LoginView({
  callbackUrl,
  errorCode,
  googleConfigured,
}: {
  callbackUrl: string;
  errorCode: string | null;
  googleConfigured: boolean;
}) {
  const [origin, setOrigin] = useState("http://localhost:3000");
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (typeof window !== "undefined") {
      setOrigin(window.location.origin);
    }
  }, []);

  const redirectUri = `${origin}/api/auth/google/callback`;
  const err = errorCode ? ERROR_MESSAGES[errorCode] ?? ERROR_MESSAGES.oauth_failed : null;

  const copyUri = async () => {
    try {
      await navigator.clipboard.writeText(redirectUri);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Ignore clipboard permission errors
    }
  };

  return (
    <div className="relative min-h-[calc(100dvh-3.5rem)] overflow-hidden bg-[#F6F6F4] px-4 py-10 sm:px-6 lg:py-16">
      {/* Subtle architectural grid backdrop */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 opacity-[0.45]"
        style={{
          backgroundImage:
            "linear-gradient(to right, rgba(24,24,27,0.045) 1px, transparent 1px), linear-gradient(to bottom, rgba(24,24,27,0.045) 1px, transparent 1px)",
          backgroundSize: "48px 48px",
        }}
      />

      <div className="relative mx-auto grid max-w-5xl items-center gap-8 lg:grid-cols-[1.08fr_0.92fr] lg:gap-12">
        {/* Left column: Protected Workspace Overview */}
        <motion.div
          initial={{ opacity: 0, y: 14 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.32, ease: [0.22, 1, 0.36, 1] }}
          className="space-y-6"
        >
          <div>
            <span className="inline-flex items-center gap-2 rounded-full border border-[#EA580C]/25 bg-[#FFF4EE] px-3 py-1 text-[11px] font-bold uppercase tracking-[0.14em] text-[#EA580C]">
              <ShieldCheck className="h-3.5 w-3.5" />
              Operations Portal Access
            </span>
            <h1 className="mt-4 font-display text-3xl font-bold tracking-tight text-zinc-950 sm:text-4xl">
              Sign in to unlock the live{" "}
              <span className="text-[#EA580C]">Command Center</span>.
            </h1>
            <p className="mt-3 max-w-xl text-sm leading-relaxed text-zinc-600 sm:text-[15px]">
              The 3D architectural tour is open to everyone. Live floor telemetry, Edge CV camera
              inputs, AI Cashflow HITL approvals, and Staff dispatch require an authenticated Google
              manager account.
            </p>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            {WORKSPACE_MODULES.map(({ icon: Icon, title, desc }) => (
              <div
                key={title}
                className="rounded-2xl border border-black/[0.07] bg-white/90 p-4 shadow-[0_4px_20px_rgba(24,24,27,0.04)]"
              >
                <div className="flex items-center gap-2.5">
                  <span className="grid h-8 w-8 shrink-0 place-items-center rounded-xl bg-[#F6F6F4] text-zinc-900 ring-1 ring-black/[0.07]">
                    <Icon className="h-4 w-4 text-[#EA580C]" />
                  </span>
                  <h2 className="font-display text-xs font-bold text-zinc-900">{title}</h2>
                </div>
                <p className="mt-2 text-xs leading-relaxed text-zinc-600">{desc}</p>
              </div>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-3 text-xs text-zinc-500">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-600/20 bg-emerald-50 px-3 py-1 font-medium text-emerald-800">
              <Lock className="h-3 w-3 text-emerald-600" />
              Edge CV stays 100% in-browser
            </span>
            <span>·</span>
            <Link href="/" className="font-semibold text-zinc-700 underline-offset-4 hover:underline">
              Explore the public 3D Tour first →
            </Link>
          </div>
        </motion.div>

        {/* Right column: Google Sign-In Card */}
        <motion.div
          initial={{ opacity: 0, y: 18 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.36, delay: 0.05, ease: [0.22, 1, 0.36, 1] }}
          className="rounded-3xl border border-black/[0.09] bg-white p-6 shadow-[0_20px_60px_rgba(24,24,27,0.09)] sm:p-8"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-zinc-100 px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-zinc-700">
              <KeyRound className="h-3 w-3 text-[#EA580C]" />
              Google OAuth 2.0
            </span>
            <span className="font-mono text-[11px] text-zinc-400">
              → {callbackUrl}
            </span>
          </div>

          <h2 className="mt-4 font-display text-2xl font-bold tracking-tight text-zinc-950">
            Manager Sign In
          </h2>
          <p className="mt-1.5 text-sm text-zinc-600">
            Authenticate with your Google account to enter the MejaVision AI dashboard.
          </p>

          {err && (
            <div
              role="alert"
              className="mt-5 flex items-start gap-2.5 rounded-2xl border border-red-600/25 bg-red-50/90 p-3.5 text-xs text-red-800"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
              <div>
                <div className="font-bold text-red-900">{err.title}</div>
                <p className="mt-0.5 leading-relaxed">{err.body}</p>
              </div>
            </div>
          )}

          <div className="mt-6">
            <GoogleSignInButton
              callbackUrl={callbackUrl}
              label="Continue with Google"
              variant="primary"
              className="w-full py-3.5 text-[15px]"
            />
          </div>

          {!googleConfigured && (
            <div className="mt-5 rounded-2xl border border-amber-500/35 bg-amber-50/90 p-4 text-xs text-amber-950">
              <div className="font-display font-bold text-amber-900">
                Setup needed: Google OAuth credentials not detected
              </div>
              <p className="mt-1 leading-relaxed text-amber-800">
                Create an OAuth 2.0 Web Client in Google Cloud Console and add these variables to{" "}
                <code className="rounded bg-amber-100 px-1 py-0.5 font-mono text-[11px]">
                  .env.local
                </code>
                :
              </p>
              <pre className="mt-2.5 overflow-x-auto rounded-xl bg-[#18181B] p-3 font-mono text-[11px] leading-relaxed text-zinc-100">
{`GOOGLE_CLIENT_ID=your-client-id.apps.googleusercontent.com
GOOGLE_CLIENT_SECRET=your-client-secret
AUTH_SECRET=any-random-32-character-secret`}
              </pre>
              <div className="mt-2.5">
                <div className="text-[11px] font-semibold text-amber-900">
                  Authorized Redirect URI to add in Google Cloud Console:
                </div>
                <div className="mt-1 flex items-center gap-1.5 rounded-xl border border-amber-600/20 bg-white px-2.5 py-1.5">
                  <code className="flex-1 truncate font-mono text-[11px] text-zinc-800">
                    {redirectUri}
                  </code>
                  <button
                    type="button"
                    onClick={copyUri}
                    className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-zinc-100 px-2 py-1 text-[10px] font-semibold text-zinc-700 hover:bg-zinc-200"
                  >
                    {copied ? <Check className="h-3 w-3 text-emerald-600" /> : <Copy className="h-3 w-3" />}
                    {copied ? "Copied" : "Copy"}
                  </button>
                </div>
              </div>
            </div>
          )}

          <div className="mt-6 space-y-2.5 border-t border-black/[0.07] pt-5 text-xs text-zinc-500">
            <div className="flex items-start gap-2">
              <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600" />
              <span>
                Signed <code className="font-mono text-[11px] text-zinc-700">HttpOnly</code> session
                cookie (HMAC-SHA256). We only read your name, email, and avatar via OpenID Connect.
              </span>
            </div>
            <div className="flex items-start gap-2">
              <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-zinc-500" />
              <span>
                Protects <code className="font-mono text-[11px] text-zinc-700">/dashboard</code>,{" "}
                <code className="font-mono text-[11px] text-zinc-700">/analytics</code>,{" "}
                <code className="font-mono text-[11px] text-zinc-700">/staff</code>, and AI Copilot
                execution routes.
              </span>
            </div>
          </div>
        </motion.div>
      </div>
    </div>
  );
}
