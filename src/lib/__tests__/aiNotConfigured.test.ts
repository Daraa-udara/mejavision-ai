import { test } from "node:test";
import assert from "node:assert/strict";
import { AiVerifyLedger, type VerifyResult } from "../cv/aiVerifyLedger";

const ask = (l: AiVerifyLedger, now: number) => l.ask({ tableId: "T1", reason: "waiting", jpeg: "x", reference: null, far: false, blind: false }, now);

test("no AI key on the server: one request, then nothing more is sent and no error is shown", async () => {
  let sent = 0;
  const l = new AiVerifyLedger(async () => {
    sent++;
    return { verdict: null, error: "not_configured", unavailable: true } satisfies VerifyResult;
  });
  await ask(l, 0);
  await ask(l, 60_000);
  assert.equal(sent, 1);
  assert.equal(l.usable, false);
  assert.equal(l.note("T1"), undefined);
});

test("a failed check never puts the server's error text on the table", async () => {
  const l = new AiVerifyLedger(async () => ({ verdict: null, error: "server error 500" }));
  await ask(l, 0);
  assert.equal(l.note("T1"), undefined);
  assert.equal(l.lastError("T1"), "server error 500");
});

test("known to have no key: nothing is ever sent", async () => {
  let sent = 0;
  const l = new AiVerifyLedger(async () => (sent++, null), () => {}, () => false);
  await ask(l, 0);
  assert.equal(sent, 0);
});
