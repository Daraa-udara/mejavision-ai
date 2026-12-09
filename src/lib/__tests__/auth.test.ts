import { test } from "node:test";
import assert from "node:assert/strict";
import {
  readCookieFromHeader,
  sanitizeCallbackUrl,
  signOAuthState,
  signSession,
  verifyFirebaseIdToken,
  verifyOAuthState,
  verifySession,
} from "../auth";

const TEST_SECRET = "mejavision-test-secret-key-32-chars-minimum";

test("signSession and verifySession round-trip including UTF-8 names", async () => {
  const user = {
    sub: "google-uid-12345",
    email: "manager@mejavision.ai",
    name: "Gerardo — Café Manager",
    picture: "https://lh3.googleusercontent.com/a/example",
  };
  const token = await signSession(user, { secret: TEST_SECRET });
  const verified = await verifySession(token, { secret: TEST_SECRET });
  assert.deepEqual(verified, user);
});

test("verifySession rejects tampered tokens and wrong secrets", async () => {
  const token = await signSession(
    { sub: "1", email: "a@b.com", name: "Alice" },
    { secret: TEST_SECRET },
  );
  const [body, sig] = token.split(".");
  const tampered = `${body}x.${sig}`;
  assert.equal(await verifySession(tampered, { secret: TEST_SECRET }), null);
  assert.equal(await verifySession(token, { secret: "another-completely-different-secret" }), null);
});

test("verifySession rejects expired sessions", async () => {
  const token = await signSession(
    { sub: "2", email: "expired@b.com", name: "Bob" },
    { secret: TEST_SECRET, ttlSeconds: -10 },
  );
  assert.equal(await verifySession(token, { secret: TEST_SECRET }), null);
});

test("signOAuthState and verifyOAuthState preserve sanitized callbackUrl", async () => {
  const signed = await signOAuthState("nonce-xyz", "/analytics?view=table", {
    secret: TEST_SECRET,
  });
  const parsed = await verifyOAuthState(signed, { secret: TEST_SECRET });
  assert.deepEqual(parsed, {
    state: "nonce-xyz",
    callbackUrl: "/analytics?view=table",
  });
});

test("sanitizeCallbackUrl prevents open redirects and loops", () => {
  assert.equal(sanitizeCallbackUrl("/dashboard"), "/dashboard");
  assert.equal(sanitizeCallbackUrl("/staff?zone=A"), "/staff?zone=A");
  assert.equal(sanitizeCallbackUrl("https://evil.example/phish"), "/dashboard");
  assert.equal(sanitizeCallbackUrl("//evil.example/phish"), "/dashboard");
  assert.equal(sanitizeCallbackUrl("/\\evil.example"), "/dashboard");
  assert.equal(sanitizeCallbackUrl("/login"), "/dashboard");
  assert.equal(sanitizeCallbackUrl("/login?error=1"), "/dashboard");
  assert.equal(sanitizeCallbackUrl("/api/auth/logout"), "/dashboard");
  assert.equal(sanitizeCallbackUrl(null), "/dashboard");
});

test("readCookieFromHeader extracts named cookie safely", () => {
  const header = "foo=bar; mejavision_session=abc.123%3D; theme=light";
  assert.equal(readCookieFromHeader(header, "mejavision_session"), "abc.123=");
  assert.equal(readCookieFromHeader(header, "missing"), undefined);
  assert.equal(readCookieFromHeader(null, "mejavision_session"), undefined);
});

test("verifyFirebaseIdToken rejects malformed or wrong-audience JWTs without network", async () => {
  assert.equal(await verifyFirebaseIdToken(undefined), null);
  assert.equal(await verifyFirebaseIdToken("not-a-jwt"), null);

  const b64 = (obj: unknown) =>
    Buffer.from(JSON.stringify(obj)).toString("base64url");
  const now = Math.floor(Date.now() / 1000);
  const wrongAud = `${b64({ alg: "RS256", kid: "k1" })}.${b64({
    aud: "wrong-project",
    iss: "https://securetoken.google.com/wrong-project",
    sub: "uid123",
    iat: now - 10,
    exp: now + 3600,
  })}.fakesig`;
  assert.equal(await verifyFirebaseIdToken(wrongAud, "mejavision-6d21b"), null);
});
