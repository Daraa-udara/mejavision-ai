// Model downloads (Hugging Face) without a Referer header.
//
// Hugging Face answers 404 to any request whose Referer is a *.workers.dev
// site, which is where the app is deployed (checked 2026-12-15: plain,
// localhost, example.com and pages.dev referrers get the file). Left to
// ONNX Runtime, the browser sends the page's origin as the referrer, every
// model download on the live site fails ("Failed to fetch" in Chrome, "Load
// failed" in Safari) and the camera drops to the COCO-SSD fallback, which
// cannot see dishes. So the bytes are fetched here and handed to ONNX Runtime.

const MODEL_FETCH: RequestInit = { referrerPolicy: "no-referrer", credentials: "omit" };

/** The model file's bytes, downloaded without a referrer or cookies. */
export async function fetchModel(url: string, fetchFn: typeof fetch = fetch): Promise<Uint8Array> {
  const res = await fetchFn(url, MODEL_FETCH);
  if (!res.ok) throw new Error(`model download failed: HTTP ${res.status} (${url.replace(/^https:\/\/huggingface\.co\//, "").replace(/\/resolve\/[^/]+/, "")})`);
  return new Uint8Array(await res.arrayBuffer());
}
