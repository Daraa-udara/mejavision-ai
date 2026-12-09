"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";
import { useAuth } from "./AuthProvider";

export function GoogleLogo({ className = "h-4 w-4" }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M23.49 12.27c0-.79-.07-1.54-.19-2.27H12v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58v3h3.86c2.26-2.09 3.56-5.17 3.56-8.82z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.86-3c-1.08.72-2.45 1.16-4.07 1.16-3.13 0-5.78-2.11-6.73-4.96H1.29v3.09C3.26 21.3 7.31 24 12 24z"
      />
      <path
        fill="#FBBC05"
        d="M5.27 14.29c-.25-.72-.38-1.49-.38-2.29s.14-1.57.38-2.29V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.98-3.09z"
      />
      <path
        fill="#EA4335"
        d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.98 3.09c.95-2.85 3.6-4.96 6.73-4.96z"
      />
    </svg>
  );
}

export default function GoogleSignInButton({
  callbackUrl = "/dashboard",
  label = "Continue with Google",
  variant = "primary",
  className = "",
  onError,
}: {
  callbackUrl?: string;
  label?: string;
  variant?: "primary" | "outline";
  className?: string;
  onError?: (code: string, message: string) => void;
}) {
  const { signInWithGoogle } = useAuth();
  const router = useRouter();
  const [pending, setPending] = useState(false);

  const handleClick = async () => {
    if (pending) return;
    setPending(true);
    try {
      const outcome = await signInWithGoogle(callbackUrl);
      if (!outcome.ok && outcome.errorCode) {
        if (onError) {
          onError(outcome.errorCode, outcome.errorMessage || "Google sign-in failed.");
        } else if (
          outcome.errorCode !== "auth/popup-closed-by-user" &&
          outcome.errorCode !== "auth/cancelled-popup-request"
        ) {
          router.push(
            `/login?error=${encodeURIComponent(outcome.errorCode)}&callbackUrl=${encodeURIComponent(callbackUrl)}`,
          );
        }
      }
    } finally {
      setPending(false);
    }
  };

  const styles =
    variant === "primary"
      ? "bg-[#18181B] text-white hover:bg-zinc-800 border border-[#18181B] shadow-[0_4px_16px_rgba(24,24,27,0.18)]"
      : "bg-white text-zinc-900 hover:bg-zinc-50 border border-black/15 shadow-xs hover:border-black/25";

  return (
    <button
      type="button"
      disabled={pending}
      onClick={handleClick}
      className={`inline-flex cursor-pointer items-center justify-center gap-2.5 rounded-xl px-5 py-3 text-sm font-semibold transition-all active:scale-[0.98] disabled:cursor-wait disabled:opacity-75 ${styles} ${className}`}
    >
      {pending ? (
        <Loader2 className="h-4 w-4 animate-spin" />
      ) : (
        <span className="grid h-5 w-5 place-items-center rounded-full bg-white p-0.5">
          <GoogleLogo className="h-3.5 w-3.5" />
        </span>
      )}
      <span>{pending ? "Signing in with Google…" : label}</span>
    </button>
  );
}
