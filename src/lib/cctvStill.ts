// Demo CCTV source: a real café CCTV frame (public/demo/cafe-interior-cctv.jpg)
// drawn onto a canvas and exposed as a MediaStream via captureStream(). The
// <video> element and the whole vision pipeline treat it exactly like camera
// footage, and every detection on it comes from COCO-SSD running on the real
// pixels: there are no ground-truth or simulated boxes.
//
// Honesty note: it is a single still frame, so people do not move. Table
// states settle on what the model sees and their timers keep running.

import type { ROI } from "./types";

export const DEMO_SRC = "/demo/cafe-interior-cctv.jpg";
export const DEMO_W = 848;
export const DEMO_H = 480;

// Table outlines for this fixed camera, drawn once by hand (pixels of the
// 848x480 frame), the way a café calibrates a mounted CCTV camera. They only
// say WHERE the tables are; whether a table is free, waiting, dining or dirty
// still comes from live detection. COCO-SSD rarely recognises the tables
// themselves from this steep fisheye angle, so auto-scan alone finds few.
const CALIBRATED_PX: [number, number, number, number][] = [
  [95, 88, 175, 135], // long window table
  [215, 110, 280, 165], // back table
  [25, 160, 80, 200], // left wall table
  [235, 165, 335, 215], // bench table, left half
  [605, 178, 685, 226], // two-top by the bar
  [335, 190, 440, 252], // bench table, right half
  [535, 200, 628, 252], // centre table
  [440, 228, 500, 268], // small table under the lamp
  [10, 340, 85, 415], // front-left round table
  [688, 400, 776, 480], // front-right round table
];

export const DEMO_ZONES: ROI[] = CALIBRATED_PX.map(([x1, y1, x2, y2]) => ({
  x: x1 / DEMO_W,
  y: y1 / DEMO_H,
  w: (x2 - x1) / DEMO_W,
  h: (y2 - y1) / DEMO_H,
}));

function stamp(d: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

export class CctvStillRenderer {
  readonly canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private raf = 0;
  private stopped = false;

  constructor() {
    this.canvas = document.createElement("canvas");
    this.canvas.width = DEMO_W;
    this.canvas.height = DEMO_H;
    this.ctx = this.canvas.getContext("2d")!;
  }

  /** Loads the frame, then streams it at 30 fps with a camera timestamp overlay. */
  async start(): Promise<MediaStream> {
    const img = new Image();
    img.src = DEMO_SRC;
    await img.decode();
    if (this.canvas.width !== img.naturalWidth || this.canvas.height !== img.naturalHeight) {
      this.canvas.width = img.naturalWidth;
      this.canvas.height = img.naturalHeight;
    }
    const loop = () => {
      if (this.stopped) return;
      this.draw(img);
      this.raf = requestAnimationFrame(loop);
    };
    loop();
    return this.canvas.captureStream(30);
  }

  stop() {
    this.stopped = true;
    cancelAnimationFrame(this.raf);
  }

  private draw(img: HTMLImageElement) {
    const c = this.ctx;
    const { width: W } = this.canvas;
    c.drawImage(img, 0, 0);
    // Camera-style overlay, kept small and in a corner so it does not cover tables.
    const label = `CAM-01  ${stamp(new Date())}`;
    c.font = "600 12px ui-monospace, SFMono-Regular, Menlo, monospace";
    const tw = c.measureText(label).width;
    const bw = tw + 30, bh = 20, bx = W - bw - 8, by = 8;
    c.fillStyle = "rgba(0,0,0,0.55)";
    c.fillRect(bx, by, bw, bh);
    c.fillStyle = Math.floor(performance.now() / 600) % 2 ? "#ef4444" : "rgba(239,68,68,0.35)";
    c.beginPath();
    c.arc(bx + 11, by + bh / 2, 4, 0, Math.PI * 2);
    c.fill();
    c.fillStyle = "#f4f4f5";
    c.textBaseline = "middle";
    c.fillText(label, bx + 21, by + bh / 2 + 0.5);
  }
}
