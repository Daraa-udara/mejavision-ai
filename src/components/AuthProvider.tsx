"use client";

import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import {
  signOut as firebaseSignOut,
  getRedirectResult,
  onIdTokenChanged,
  signInWithPopup,
  signInWithRedirect,
  type User as FirebaseUser,
} from "firebase/auth";
import type { SessionUser } from "@/lib/auth";
import {
  createGoogleAuthProvider,
  getFirebaseAuth,
  initFirebaseAnalytics,
} from "@/lib/firebase";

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

async function syncFirebaseTokenToCookie(fbUser: FirebaseUser): Promise<SessionUser | null> {
  const idToken = await fbUser.getIdToken();
  const res = await fetch("/api/auth/session", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ idToken }),
  });
  if (!res.ok) return null;
  const data = (await res.json()) as { authenticated: boolean; user: SessionUser | null };
  return data.authenticated ? data.user : null;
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
      }
      setGoogleConfigured(data.googleConfigured);
    } catch {
      // Fall back to Firebase client listener state
    }
  }, []);

  // Initialize Firebase Analytics + observe Firebase Auth ID token lifecycle
  useEffect(() => {
    void initFirebaseAnalytics();

    const auth = getFirebaseAuth();

    // Complete any pending signInWithRedirect result (used when popups are blocked)
    getRedirectResult(auth)
      .then(async (cred) => {
        if (cred?.user) {
          const synced = await syncFirebaseTokenToCookie(cred.user);
          if (synced) setUser(synced);
        }
      })
      .catch(() => {
        // Handled via normal auth flow
      });

    const unsub = onIdTokenChanged(auth, async (fbUser) => {
      if (signingOutRef.current) return;
      if (fbUser) {
        try {
          const synced = await syncFirebaseTokenToCookie(fbUser);
          if (synced) {
            setUser(synced);
            setLoading(false);
            return;
          }
        } catch {
          // Fallback to display values while network recovers
        }
        setUser({
          sub: fbUser.uid,
          email: fbUser.email || "",
          name: fbUser.displayName || fbUser.email?.split("@")[0] || "Operator",
          picture: fbUser.photoURL || undefined,
        });
        setLoading(false);
      } else {
        await refresh();
        setLoading(false);
      }
    });

    return () => unsub();
  }, [refresh]);

  useEffect(() => {
    void refresh();
  }, [pathname, refresh]);

  const signInWithGoogle = useCallback(
    async (callbackUrl = "/dashboard"): Promise<SignInOutcome> => {
      const auth = getFirebaseAuth();
      const provider = createGoogleAuthProvider();
      try {
        const result = await signInWithPopup(auth, provider);
        const synced = await syncFirebaseTokenToCookie(result.user);
        if (!synced) {
          return {
            ok: false,
            errorCode: "session_sync_failed",
            errorMessage: "Signed in with Google, but establishing the server session cookie failed.",
          };
        }
        setUser(synced);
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

        // Automatically fall back to redirect flow if browser blocked the popup window
        if (code === "auth/popup-blocked") {
          await signInWithRedirect(auth, provider);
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
      await firebaseSignOut(getFirebaseAuth()).catch(() => {});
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
