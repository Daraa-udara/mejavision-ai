import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { SESSION_COOKIE, isGoogleAuthConfigured, verifySession } from "@/lib/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE)?.value;
  const user = await verifySession(token);

  return NextResponse.json(
    {
      authenticated: Boolean(user),
      user,
      googleConfigured: isGoogleAuthConfigured(),
    },
    {
      headers: { "Cache-Control": "no-store, max-age=0" },
    },
  );
}
