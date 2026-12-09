// Synthetic top-down restaurant CCTV, rendered from a SimWorld onto a canvas
// and exposed as a MediaStream via captureStream(). The <video> element and
// the whole vision pipeline treat it exactly like uploaded footage.
//
// Honesty note: COCO-SSD is trained on photos and will not reliably detect
// drawn top-down people, so the renderer can also emit its ground-truth
// person / table boxes ("SIM" detections, drawn dashed in the overlay).
// Tableware is NOT given as ground truth: plates are found by the real
// zoom pass + Tabletop Surface Analyzer on the rendered pixels.

import type { Detection } from "./types";
import { SimWorld, mulberry32, type SimTable } from "./simulation";

export const DEMO_W = 1280;
export const DEMO_H = 720;

interface Walker {
  x: number;
  y: number;
  vx: number;
  color: string;
  lane: number;
}

const SKIN = ["#c68642", "#8d5524", "#e0ac69", "#f1c27d", "#a0522d"];
const SHIRTS = ["#3b82f6", "#ef4444", "#10b981", "#f59e0b", "#8b5cf6", "#ec4899", "#14b8a6", "#64748b", "#f97316"];
const FOODS = ["#d97706", "#b45309", "#65a30d", "#dc2626", "#ca8a04"];

export class DemoRenderer {
  readonly canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private raf = 0;
  private noise: HTMLCanvasElement;
  private walkers: Walker[];
  private rnd = mulberry32(7);
  private lastT = performance.now();

  constructor(public world: SimWorld) {
    this.canvas = document.createElement("canvas");
    this.canvas.width = DEMO_W;
    this.canvas.height = DEMO_H;
    this.ctx = this.canvas.getContext("2d")!;
    this.noise = document.createElement("canvas");
    this.noise.width = 256;
    this.noise.height = 256;
    const nctx = this.noise.getContext("2d")!;
    const img = nctx.createImageData(256, 256);
    for (let i = 0; i < img.data.length; i += 4) {
      const v = Math.random() * 255;
      img.data[i] = img.data[i + 1] = img.data[i + 2] = v;
      img.data[i + 3] = 18;
    }
    nctx.putImageData(img, 0, 0);
    // Aisle walkers (passers-by) exercise the 1.5 s dwell filter.
    this.walkers = [0, 1, 2].map((i) => ({
      x: this.rnd() * DEMO_W,
      y: 0,
      vx: (i % 2 ? -1 : 1) * (90 + this.rnd() * 60),
      color: SHIRTS[(i * 3) % SHIRTS.length],
      lane: i,
    }));
  }

  /** Aisle y positions sit between the table rows (normalised). */
  private laneY(lane: number): number {
    return [0.5, 0.08, 0.92][lane % 3];
  }

  start(): MediaStream {
    const loop = () => {
      this.draw();
      this.raf = requestAnimationFrame(loop);
    };
    this.raf = requestAnimationFrame(loop);
    return this.canvas.captureStream(30);
  }

  stop() {
    cancelAnimationFrame(this.raf);
  }

  private seatPositions(tb: SimTable, n: number): { x: number; y: number }[] {
    const { x, y, w, h } = tb.roi;
    const pts: { x: number; y: number }[] = [];
    const perSide = Math.ceil(n / 2);
    for (let i = 0; i < n; i++) {
      const top = i % 2 === 0;
      const k = Math.floor(i / 2);
      const fx = x + w * ((k + 1) / (perSide + 1));
      pts.push({ x: fx, y: top ? y - h * 0.18 : y + h * 1.18 });
    }
    return pts;
  }

  private draw() {
    const now = performance.now();
    const dt = Math.min(0.1, (now - this.lastT) / 1000);
    this.lastT = now;
    const c = this.ctx;
    const W = DEMO_W, H = DEMO_H;

    // Floor: warm tiles
    c.fillStyle = "#3a3128";
    c.fillRect(0, 0, W, H);
    c.strokeStyle = "rgba(0,0,0,0.25)";
    c.lineWidth = 1;
    for (let x = 0; x < W; x += 64) { c.beginPath(); c.moveTo(x, 0); c.lineTo(x, H); c.stroke(); }
    for (let y = 0; y < H; y += 64) { c.beginPath(); c.moveTo(0, y); c.lineTo(W, y); c.stroke(); }
    // Kitchen pass at top-right, entrance bottom-left
    c.fillStyle = "#1f2937";
    c.fillRect(W * 0.78, 0, W * 0.22, 26);
    c.fillStyle = "#94a3b8";
    c.font = "12px monospace";
    c.fillText("KITCHEN PASS", W * 0.8, 17);
    c.fillStyle = "#14532d";
    c.fillRect(0, H - 18, 140, 18);
    c.fillStyle = "#bbf7d0";
    c.fillText("ENTRANCE", 12, H - 5);

    for (const tb of this.world.tables) this.drawTable(tb);

    // Walkers
    for (const wk of this.walkers) {
      wk.x += wk.vx * dt * Math.max(1, this.world.cfg.rush ? 1.2 : 1);
      if (wk.x > W + 30) wk.x = -30;
      if (wk.x < -30) wk.x = W + 30;
      wk.y = this.laneY(wk.lane) * H + Math.sin(now / 400 + wk.lane) * 4;
      this.drawPerson(wk.x, wk.y, wk.color, SKIN[wk.lane % SKIN.length], 0);
    }

    // CCTV grain + vignette + timestamp
    c.globalAlpha = 1;
    const ox = (now / 16) % 256;
    for (let x = -256; x < W; x += 256) for (let y = -256; y < H; y += 256) c.drawImage(this.noise, x + ox, y + ((ox * 1.7) % 256));
    const g = c.createRadialGradient(W / 2, H / 2, H * 0.4, W / 2, H / 2, H * 0.95);
    g.addColorStop(0, "rgba(0,0,0,0)");
    g.addColorStop(1, "rgba(0,0,0,0.55)");
    c.fillStyle = g;
    c.fillRect(0, 0, W, H);
    c.fillStyle = "rgba(0,0,0,0.5)";
    c.fillRect(W - 290, 8, 282, 24);
    c.fillStyle = "#e5e7eb";
    c.font = "14px monospace";
    c.fillText(`CAM-01  ${new Date().toLocaleString("id-ID")}`, W - 282, 25);
  }

  private drawTable(tb: SimTable) {
    const c = this.ctx;
    const W = DEMO_W, H = DEMO_H;
    const x = tb.roi.x * W, y = tb.roi.y * H, w = tb.roi.w * W, h = tb.roi.h * H;
    const seed = Number(tb.id.slice(1));
    // chairs
    const chairs = this.seatPositions(tb, tb.seats);
    c.fillStyle = "#4b3621";
    for (const p of chairs) c.fillRect(p.x * W - 13, p.y * H - 11, 26, 22);
    // table top with grain
    c.fillStyle = "#8a5a35";
    c.fillRect(x, y, w, h);
    c.strokeStyle = "rgba(60,35,15,0.35)";
    for (let i = 4; i < h; i += 7) { c.beginPath(); c.moveTo(x, y + i); c.lineTo(x + w, y + i + Math.sin(i + seed) * 2); c.stroke(); }
    c.strokeStyle = "#5c3a1e";
    c.lineWidth = 3;
    c.strokeRect(x, y, w, h);
    c.lineWidth = 1;

    const cx = x + w / 2, cy = y + h / 2;
    const r = Math.min(w, h) * 0.3;
    if (tb.phase === "eating" || tb.phase === "dirty") {
      // centre platter
      c.fillStyle = "#f1f0ea";
      c.beginPath(); c.arc(cx, cy, r, 0, Math.PI * 2); c.fill();
      c.strokeStyle = "#cfcac0"; c.lineWidth = 3;
      c.beginPath(); c.arc(cx, cy, r * 0.88, 0, Math.PI * 2); c.stroke();
      c.lineWidth = 1;
      if (tb.phase === "eating") {
        c.fillStyle = FOODS[seed % FOODS.length];
        c.beginPath(); c.arc(cx, cy, r * 0.55, 0, Math.PI * 2); c.fill();
        c.fillStyle = "#65a30d";
        c.beginPath(); c.arc(cx + r * 0.25, cy - r * 0.2, r * 0.18, 0, Math.PI * 2); c.fill();
      } else {
        c.fillStyle = "rgba(120,70,20,0.6)";
        for (let i = 0; i < 5; i++) { c.beginPath(); c.arc(cx + Math.cos(i * 1.7) * r * 0.4, cy + Math.sin(i * 2.3) * r * 0.4, 3, 0, Math.PI * 2); c.fill(); }
      }
      // cups at corners
      c.fillStyle = "#e2e8f0";
      for (const [dx, dy] of [[0.15, 0.25], [0.85, 0.75]]) {
        c.beginPath(); c.arc(x + w * dx, y + h * dy, 6, 0, Math.PI * 2); c.fill();
        c.fillStyle = "#78350f";
        c.beginPath(); c.arc(x + w * dx, y + h * dy, 3.5, 0, Math.PI * 2); c.fill();
        c.fillStyle = "#e2e8f0";
      }
    }
    // guests
    if (tb.phase === "seated" || tb.phase === "eating") {
      const pts = this.seatPositions(tb, Math.min(tb.guests, tb.seats));
      pts.forEach((p, i) =>
        this.drawPerson(p.x * W, p.y * H, SHIRTS[(seed * 3 + i) % SHIRTS.length], SKIN[(seed + i) % SKIN.length], Math.sin(performance.now() / 700 + i) * 1.5),
      );
    }
    // busser arrives during the last 2.5 s before the reset
    if (tb.phase === "dirty" && tb.cleanAt !== Infinity && tb.cleanAt - this.world.t < 2500) {
      this.drawPerson(x + w + 18, cy, "#111827", "#c68642", 0);
    }
  }

  private drawPerson(px: number, py: number, shirt: string, skin: string, wobble: number) {
    const c = this.ctx;
    c.fillStyle = "rgba(0,0,0,0.3)";
    c.beginPath(); c.ellipse(px + 3, py + 4, 18, 12, 0, 0, Math.PI * 2); c.fill();
    c.fillStyle = shirt;
    c.beginPath(); c.ellipse(px + wobble, py, 17, 11, 0, 0, Math.PI * 2); c.fill();
    c.fillStyle = skin;
    c.beginPath(); c.arc(px + wobble, py, 7.5, 0, Math.PI * 2); c.fill();
    c.fillStyle = "#1c1917";
    c.beginPath(); c.arc(px + wobble, py - 1.5, 6.5, Math.PI * 1.05, Math.PI * 1.95); c.fill();
  }

  /** Ground-truth detections (persons + tables) for the current frame. */
  groundTruth(): Detection[] {
    const W = DEMO_W, H = DEMO_H;
    const out: Detection[] = [];
    const pw = 36 / W, ph = 24 / H;
    for (const tb of this.world.tables) {
      out.push({ label: "dining table", score: 0.99, ...tb.roi, source: "sim" });
      if (tb.phase === "seated" || tb.phase === "eating") {
        for (const p of this.seatPositions(tb, Math.min(tb.guests, tb.seats))) {
          out.push({ label: "person", score: 0.97, x: p.x - pw / 2, y: p.y - ph / 2, w: pw, h: ph, source: "sim" });
        }
      }
      if (tb.phase === "dirty" && tb.cleanAt !== Infinity && tb.cleanAt - this.world.t < 2500) {
        const bx = tb.roi.x + tb.roi.w + 18 / W;
        out.push({ label: "person", score: 0.95, x: bx - pw / 2, y: tb.roi.y + tb.roi.h / 2 - ph / 2, w: pw, h: ph, source: "sim" });
      }
    }
    for (const wk of this.walkers) {
      out.push({ label: "person", score: 0.93, x: wk.x / W - pw / 2, y: wk.y / H - ph / 2, w: pw, h: ph, source: "sim" });
    }
    return out;
  }
}
