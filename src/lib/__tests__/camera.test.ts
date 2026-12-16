import { test } from "node:test";
import assert from "node:assert/strict";
import {
  BLURRY_SHARPNESS,
  CameraHealth,
  MOVED_SHARE,
  SHARP_H,
  SHARP_W,
  THUMB_H,
  THUMB_W,
  changedShare,
  gainFor,
  sharpness,
} from "../cameraHealth";
import { createTable, rezone } from "../stateMachine";

/** A textured test picture: a checkerboard with a gradient, plus optional noise and shift. */
function picture(w: number, h: number, opts: { shift?: number; scale?: number; noise?: number; seed?: number } = {}) {
  const { shift = 0, scale = 1, noise = 1.5 } = opts;
  let seed = opts.seed ?? 1;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * 2;
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const u = (x + shift) * (64 / w);
      const v = y * (36 / h);
      const base = (Math.floor(u / 5) + Math.floor(v / 4)) % 2 ? 170 : 70;
      out[y * w + x] = Math.max(0, Math.min(255, (base + u * 0.8) * scale + rnd() * noise));
    }
  return out;
}

const blur = (l: Float32Array, w: number, h: number, r: number) => {
  const out = new Float32Array(l.length);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let s = 0;
      let n = 0;
      for (let dy = -r; dy <= r; dy++)
        for (let dx = -r; dx <= r; dx++) {
          const xx = Math.min(w - 1, Math.max(0, x + dx));
          const yy = Math.min(h - 1, Math.max(0, y + dy));
          s += l[yy * w + xx];
          n++;
        }
      out[y * w + x] = s / n;
    }
  return out;
};

test("a steady, sharp picture is healthy and usable", () => {
  const h = new CameraHealth();
  let r;
  for (let t = 0; t <= 30_000; t += 500) r = h.update(picture(THUMB_W, THUMB_H, { seed: t + 1 }), picture(SHARP_W, SHARP_H, { seed: t + 2 }), t);
  assert.equal(r!.issue, null);
  assert.equal(r!.usable, true);
  assert.equal(r!.gain, 1);
});

test("a covered lens is unusable within a second, so the tables are held", () => {
  const h = new CameraHealth();
  const black = new Float32Array(THUMB_W * THUMB_H).fill(12);
  const blackS = new Float32Array(SHARP_W * SHARP_H).fill(12);
  assert.equal(h.update(black, blackS, 0).usable, true, "one dim frame is not yet a covered lens");
  const r = h.update(black, blackS, 1000);
  assert.equal(r.issue, "covered");
  assert.equal(r.usable, false);
  assert.equal(h.update(new Float32Array(THUMB_W * THUMB_H).fill(2), blackS, 1100).usable, false, "pure black counts at once");
});

test("a picture that never changes for 20 s is frozen; sensor noise is not", () => {
  const h = new CameraHealth();
  const still = picture(THUMB_W, THUMB_H, { noise: 0 });
  const stillS = picture(SHARP_W, SHARP_H, { noise: 0 });
  let r;
  for (let t = 0; t <= 19_000; t += 500) r = h.update(still, stillS, t);
  assert.equal(r!.usable, true);
  r = h.update(still, stillS, 20_500);
  assert.equal(r.issue, "frozen");
  assert.equal(r.usable, false);
  r = h.update(picture(THUMB_W, THUMB_H, { seed: 9 }), stillS, 21_000);
  assert.equal(r.usable, true, "the picture moving again ends it");
});

test("a camera that was knocked is flagged after 3 s; dimming lights are not", () => {
  const h = new CameraHealth();
  for (let t = 0; t < 2000; t += 500) h.update(picture(THUMB_W, THUMB_H, { seed: t + 3 }), picture(SHARP_W, SHARP_H), t);
  // Lights dim to 60%: same view, normalised away.
  for (let t = 2000; t < 8000; t += 500) assert.notEqual(h.update(picture(THUMB_W, THUMB_H, { scale: 0.6, seed: t }), picture(SHARP_W, SHARP_H), t).issue, "moved");
  // The camera turns by ~5% of the view.
  let r;
  for (let t = 8000; t <= 11_500; t += 500) r = h.update(picture(THUMB_W, THUMB_H, { shift: 3, scale: 0.6, seed: t }), picture(SHARP_W, SHARP_H), t);
  assert.ok(r!.changed > MOVED_SHARE, `changed ${r!.changed}`);
  assert.equal(r!.issue, "moved");
  assert.equal(r!.usable, true, "the detections are still real; only the zones may be off");
  h.resetReference();
  r = h.update(picture(THUMB_W, THUMB_H, { shift: 3, scale: 0.6, seed: 99 }), picture(SHARP_W, SHARP_H), 12_000);
  assert.notEqual(r.issue, "moved", "accepting the new view clears it");
});

test("blur and darkness are measured, and a dark picture gets brightened", () => {
  const sharp = picture(SHARP_W, SHARP_H);
  const soft = blur(sharp, SHARP_W, SHARP_H, 3);
  assert.ok(sharpness(sharp, SHARP_W, SHARP_H) > BLURRY_SHARPNESS);
  assert.ok(sharpness(soft, SHARP_W, SHARP_H) < BLURRY_SHARPNESS);
  assert.ok(Math.abs(sharpness(picture(SHARP_W, SHARP_H, { scale: 0.4 }), SHARP_W, SHARP_H) - sharpness(sharp, SHARP_W, SHARP_H)) < 0.15, "dim is not blurry");
  assert.equal(gainFor(120), 1);
  assert.ok(gainFor(45) > 2 && gainFor(45) <= 2.2);
  assert.ok(changedShare(picture(THUMB_W, THUMB_H), picture(THUMB_W, THUMB_H, { seed: 5 })) < 0.1);
});

test("re-zoning keeps a table's state only where the new zone covers it", () => {
  const a = { ...createTable("T1", "Meja 1", "A", { x: 0.1, y: 0.1, w: 0.2, h: 0.2 }, 0), status: "DINING" as const, guests: 3 };
  const b = { ...createTable("T2", "Meja 2", "B", { x: 0.6, y: 0.1, w: 0.2, h: 0.2 }, 0), status: "DIRTY" as const };
  // Instant mode: one zone over the whole picture overlaps each table by 5%.
  const instant = rezone([a, b], [{ x: 0.04, y: 0.04, w: 0.92, h: 0.92 }], 1000);
  assert.equal(instant[0].status, "AVAILABLE", "the whole-frame zone does not inherit Meja 1's diners");
  // A re-scan finds the two tables a little off, in the other order.
  const rescan = rezone([a, b], [{ x: 0.61, y: 0.11, w: 0.2, h: 0.2 }, { x: 0.11, y: 0.1, w: 0.19, h: 0.21 }], 1000);
  assert.equal(rescan[0].status, "DIRTY");
  assert.equal(rescan[0].name, "Meja 1", "renumbered in the new order");
  assert.equal(rescan[1].status, "DINING");
  assert.equal(rescan[1].guests, 3);
  // A brand-new table elsewhere starts empty.
  const more = rezone([a], [{ x: 0.1, y: 0.1, w: 0.2, h: 0.2 }, { x: 0.4, y: 0.6, w: 0.2, h: 0.2 }], 1000);
  assert.equal(more[0].status, "DINING");
  assert.equal(more[1].status, "AVAILABLE");
});

import { checkStreamUrl, safeToRemember } from "../videoSources";

test("stream addresses: the format is guessed, and what a browser cannot open is explained", () => {
  const ok = (u: string) => {
    const r = checkStreamUrl(u);
    assert.ok(r.ok, `${u}: ${!r.ok && r.reason}`);
    return r.ok ? r.format : null;
  };
  assert.equal(ok("https://cam.example/live/index.m3u8"), "hls");
  assert.equal(ok("https://cam.example/api/stream.mjpeg?src=door"), "mjpeg");
  assert.equal(ok("https://cam.example/cgi-bin/video.cgi"), "mjpeg");
  assert.equal(ok("https://cam.example/snapshot.jpg"), "snapshot");
  assert.equal(ok("https://cam.example/api/stream.mp4?src=hall"), "video");
  assert.equal(ok("http://localhost:1984/api/stream.m3u8?src=cam"), "hls", "http is fine on this machine");

  const why = (u: string, secure = true) => {
    const r = checkStreamUrl(u, "auto", secure);
    assert.equal(r.ok, false, u);
    return r.ok ? "" : r.reason;
  };
  assert.match(why("rtsp://192.168.1.20:554/stream1"), /RTSP/);
  assert.match(why("https://admin:1234@cam.example/video.mjpg"), /password/);
  assert.match(why("http://192.168.1.20/video.mjpg"), /https/);
  assert.equal(checkStreamUrl("http://192.168.1.20/video.mjpg", "auto", false).ok, true, "allowed when the page itself is http");
  assert.match(why("ftp://cam.example/x"), /http/);
  assert.match(why("not a url"), /address/);
  assert.match(why("   "), /Enter/);

  const forced = checkStreamUrl("https://cam.example/x", "mjpeg");
  assert.ok(forced.ok && forced.format === "mjpeg" && !forced.guessed);
});

test("an address with a secret in it is never remembered", () => {
  assert.equal(safeToRemember("https://cam.example/stream.m3u8"), true);
  assert.equal(safeToRemember("https://cam.example/stream.m3u8?token=abc"), false);
  assert.equal(safeToRemember("https://cam.example/video.cgi?user=a&pwd=b"), false);
  assert.equal(safeToRemember("https://u:p@cam.example/x"), false);
});

test("a sharp picture that is mostly plain wall is not called blurry", () => {
  const sharp = picture(SHARP_W, SHARP_H);
  const wall = new Float32Array(SHARP_W * SHARP_H);
  for (let y = 0; y < SHARP_H; y++)
    for (let x = 0; x < SHARP_W; x++) wall[y * SHARP_W + x] = x >= 130 && y >= 60 ? sharp[y * SHARP_W + x] : 190 - y * 0.4 + ((x * 7 + y * 13) % 3) - 1;
  assert.ok(sharpness(wall, SHARP_W, SHARP_H) > BLURRY_SHARPNESS);
  assert.ok(sharpness(blur(wall, SHARP_W, SHARP_H, 4), SHARP_W, SHARP_H) < sharpness(wall, SHARP_W, SHARP_H));
});
