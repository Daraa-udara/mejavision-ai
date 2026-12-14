import { test } from "node:test";
import assert from "node:assert/strict";
import { fetchModel } from "../modelFetch";

const URL_ = "https://huggingface.co/onnx-community/dfine_s_coco-ONNX/resolve/abc/onnx/model_fp16.onnx";

test("model downloads send no referrer (Hugging Face answers 404 to a *.workers.dev referrer)", async () => {
  let seen: RequestInit | undefined;
  const fake = (async (_u: string, init?: RequestInit) => {
    seen = init;
    return new Response(new Uint8Array([1, 2, 3]));
  }) as typeof fetch;
  const bytes = await fetchModel(URL_, fake);
  assert.deepEqual([...bytes], [1, 2, 3]);
  assert.equal(seen?.referrerPolicy, "no-referrer");
  assert.equal(seen?.credentials, "omit");
});

test("a failed download says which model and the HTTP status", async () => {
  const fake = (async () => new Response("nope", { status: 404 })) as typeof fetch;
  await assert.rejects(fetchModel(URL_, fake), /HTTP 404.*dfine_s_coco-ONNX/);
});
