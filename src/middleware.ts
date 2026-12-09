import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { SESSION_COOKIE, sanitizeCallbackUrl, verifySession } from "@/lib/auth";

const PROTECTED_PREFIXES = ["/dashboard", "/analytics", "/staff"];

function isProtectedPath(pathname: string): boolean {
  return PROTECTED_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
}

export async function middleware(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  const sessionToken = request.cookies.get(SESSION_COOKIE)?.value;
  const sessionUser = await verifySession(sessionToken);

  if (isProtectedPath(pathname)) {
    if (!sessionUser) {
      const loginUrl = new URL("/login", request.url);
      loginUrl.searchParams.set("callbackUrl", `${pathname}${search}`);
      const res = NextResponse.redirect(loginUrl);
      if (sessionToken) {
        // Clear stale or invalid session cookie
        res.cookies.delete(SESSION_COOKIE);
      }
      return res;
    }
    return NextResponse.next();
  }

  if (pathname === "/login" && sessionUser) {
    const callbackUrl = sanitizeCallbackUrl(
      request.nextUrl.searchParams.get("callbackUrl"),
      "/dashboard",
    );
    return NextResponse.redirect(new URL(callbackUrl, request.url));
  }

  return NextResponse.next();
}

export const config = {
  matcher: ["/dashboard/:path*", "/analytics/:path*", "/staff/:path*", "/login"],
};
