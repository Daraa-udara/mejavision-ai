"use client";

import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import type { User as FirebaseUser } from "firebase/auth";
import type { SessionUser } from "@/lib/auth";

export interface SignInOutcome {
  ok: boolean;
  errorCode?: string;
  errorMessage?: string;
}

interface AuthContextValue {
  user: SessionUser | null;
  authenticated: boolean;
  loading: boolean;
  googleConfigured: boolean;
  refresh: () => Promise<void>;
  signInWithGoogle: (callbackUrl?: string) => Promise<SignInOutcome>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue>({
  user: null,
  authenticated: false,
  loading: true,
  googleConfigured: true,
  refresh: async () => {},
  signInWithGoogle: async () => ({ ok: false }),
  signOut: async () => {},
});

interface SyncResult {
  user: SessionUser | null;
  reason?: string;
}

let inflightSync: { uid: string; promise: Promise<SyncResult> } | null = null;

async function postIdTokenToServer(idToken: string): Promise<SyncResult> {
  try {
    const res = await fetch("/api/auth/session", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ idToken }),
    });
    const data = (await res.json().catch(() => ({}))) as {
      authenticated?: boolean;
      user?: SessionUser | null;
      reason?: string;
      error?: string;
    };
    if (res.ok && data.authenticated && data.user) {
      return { user: data.user };
    }
    return { user: null, reason: data.reason || data.error || `http_${res.status}` };
  } catch (err) {
    return {
      user: null,
      reason: err instanceof Error ? err.message : "network_error",
    };
  }
}

async function syncFirebaseTokenToCookie(fbUser: FirebaseUser): Promise<SyncResult> {
  if (inflightSync && inflightSync.uid === fbUser.uid) {
    return inflightSync.promise;
  }

  const run = async (): Promise<SyncResult> => {
    const idToken = await fbUser.getIdToken(false);
    const first = await postIdTokenToServer(idToken);
    if (first.user) return first;

    await new Promise((r) => setTimeout(r, 350));
    const freshToken = await fbUser.getIdToken(true);
    return postIdTokenToServer(freshToken);
  };

  const promise = run().finally(() => {
    if (inflightSync?.promise === promise) {
      inflightSync = null;
    }
  });
  inflightSync = { uid: fbUser.uid, promise };
  return promise;
}

/** Lazily loads Firebase SDK chunks so the Landing Page (/) never bundles Firebase upfront. */
async function loadFirebaseModules() {
  const [fbAuth, fbLib] = await Promise.all([
    import("firebase/auth"),
    import("@/lib/firebase"),
  ]);
  return { fbAuth, fbLib };
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const [user, setUser] = useState<SessionUser | null>(null);
  const [googleConfigured, setGoogleConfigured] = useState(true);
  const [loading, setLoading] = useState(true);
  const signingOutRef = useRef(false);

  const refresh = useCallback(async () => {
    try {
      const res = await fetch("/api/auth/session", { cache: "no-store" });
      if (!res.ok) throw new Error("session fetch failed");
      const data = (await res.json()) as {
        authenticated: boolean;
        user: SessionUser | null;
        googleConfigured: boolean;
      };
      if (data.authenticated && data.user) {
        setUser(data.user);
      } else {
        setUser(null);
      }
      setGoogleConfigured(data.googleConfigured);
    } catch {
      // Fall back to existing state
    } finally {
      setLoading(false);
    }
  }, []);

  // Fast server-cookie check immediately on mount & route change (skip completely on standalone public /chaos, /connect, and /time-machine demos)
  useEffect(() => {
    if (
      pathname === "/chaos" ||
      pathname === "/connect" ||
      pathname === "/connect/join" ||
      pathname === "/time-machine"
    ) {
      setLoading(false);
      return;
    }
    void refresh();
  }, [pathname, refresh]);

  // Lazily observe Firebase Auth redirect results & token refreshes ONLY on /login or protected routes (never on `/`, `/chaos`, `/connect*`, or `/time-machine`)
  useEffect(() => {
    if (
      pathname === "/" ||
      pathname === "/chaos" ||
      pathname === "/connect" ||
      pathname === "/connect/join" ||
      pathname === "/time-machine"
    )
      return;

    let cancelled = false;
    let unsub: (() => void) | null = null;

    void loadFirebaseModules()
      .then(({ fbAuth, fbLib }) => {
        if (cancelled) return;
        void fbLib.initFirebaseAnalytics();
        const auth = fbLib.getFirebaseAuth();

        fbAuth
          .getRedirectResult(auth)
          .then(async (cred) => {
            if (!cancelled && cred?.user) {
              const synced = await syncFirebaseTokenToCookie(cred.user);
              if (!cancelled && synced.user) setUser(synced.user);
            }
          })
          .catch(() => {});

        unsub = fbAuth.onIdTokenChanged(auth, async (fbUser) => {
          if (cancelled || signingOutRef.current) return;
          if (fbUser) {
            try {
              const synced = await syncFirebaseTokenToCookie(fbUser);
              if (!cancelled && synced.user) {
                setUser(synced.user);
                setLoading(false);
                return;
              }
            } catch {
              // Handled on explicit sign-in
            }
            if (!cancelled) setLoading(false);
          } else {
            await refresh();
          }
        });
      })
      .catch(() => {});

    return () => {
      cancelled = true;
      unsub?.();
    };
  }, [pathname, refresh]);

  const signInWithGoogle = useCallback(
    async (callbackUrl = "/dashboard"): Promise<SignInOutcome> => {
      const { fbAuth, fbLib } = await loadFirebaseModules();
      const auth = fbLib.getFirebaseAuth();
      const provider = fbLib.createGoogleAuthProvider();
      try {
        const result = await fbAuth.signInWithPopup(auth, provider);
        const synced = await syncFirebaseTokenToCookie(result.user);
        if (!synced.user) {
          return {
            ok: false,
            errorCode: synced.reason ? `session_sync:${synced.reason}` : "session_sync_failed",
            errorMessage: "Signed in with Google, but establishing the server session cookie failed.",
          };
        }
        setUser(synced.user);
        router.push(callbackUrl);
        router.refresh();
        return { ok: true };
      } catch (err: unknown) {
        const code =
          typeof err === "object" && err !== null && "code" in err
            ? String((err as { code: unknown }).code)
            : "oauth_failed";
        const message =
          err instanceof Error ? err.message : "Google sign-in could not be completed.";

        if (code === "auth/popup-blocked") {
          await fbAuth.signInWithRedirect(auth, provider);
          return { ok: true };
        }

        return { ok: false, errorCode: code, errorMessage: message };
      }
    },
    [router],
  );

  const signOut = useCallback(async () => {
    signingOutRef.current = true;
    try {
      const { fbAuth, fbLib } = await loadFirebaseModules();
      await fbAuth.signOut(fbLib.getFirebaseAuth()).catch(() => {});
      await fetch("/api/auth/logout", { method: "POST" });
    } finally {
      setUser(null);
      signingOutRef.current = false;
      router.push("/");
      router.refresh();
    }
  }, [router]);

  return (
    <AuthContext.Provider
      value={{
        user,
        authenticated: Boolean(user),
        loading,
        googleConfigured,
        refresh,
        signInWithGoogle,
        signOut,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}
