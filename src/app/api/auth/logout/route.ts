import { NextResponse } from "next/server";
import { OAUTH_STATE_COOKIE, SESSION_COOKIE } from "@/lib/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST() {
  const res = NextResponse.json({ ok: true });
  res.cookies.delete(SESSION_COOKIE);
  res.cookies.delete(OAUTH_STATE_COOKIE);
  return res;
}
