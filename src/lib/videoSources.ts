// Every kind of picture the Live Camera can watch, on any device: the
// device's own cameras, an IP / CCTV camera stream, a shared screen or
// window (an NVR or CCTV viewer app), or a recorded video file. Each one
// ends up in the same <video> element, so detection, zones and timers work
// the same for all of them. Nothing is uploaded: streams and files are
// read by this browser tab only.

export type SourceKind = "camera" | "url" | "screen" | "file";
export type UrlFormat = "auto" | "hls" | "mjpeg" | "video" | "snapshot";
export type PerfMode = "auto" | "lite" | "full";

export interface Capabilities {
  camera: boolean;
  screen: boolean;
  secure: boolean;
}

/** What this browser can do. */
export function capabilities(): Capabilities {
  const md = typeof navigator !== "undefined" ? navigator.mediaDevices : undefined;
  return {
    camera: !!md?.getUserMedia,
    // Phones and tablets cannot share their screen from a browser.
    screen: !!md && typeof (md as MediaDevices).getDisplayMedia === "function",
    secure: typeof window !== "undefined" && window.isSecureContext,
  };
}

/**
 * Light or full detection for this device. Phones, small tablets, slow or
 * metered connections and low-memory or low-core devices run Lite: the fast
 * detector only (no 84 MB accuracy-model download), 720p, about 5 passes a
 * second, which keeps a phone cool and its battery alive on a tripod.
 */
export function autoPerf(): "lite" | "full" {
  if (typeof navigator === "undefined") return "full";
  const nav = navigator as Navigator & {
    deviceMemory?: number;
    connection?: { saveData?: boolean; effectiveType?: string };
  };
  const slowNet = !!nav.connection?.saveData || /(^|-)(2g|3g)$/.test(nav.connection?.effectiveType ?? "");
  const lowMem = nav.deviceMemory !== undefined && nav.deviceMemory <= 4;
  const fewCores = (nav.hardwareConcurrency ?? 8) <= 4;
  const handheld =
    typeof window !== "undefined" &&
    window.matchMedia?.("(pointer: coarse)").matches &&
    Math.min(window.screen.width, window.screen.height) < 820;
  return slowNet || lowMem || fewCores || handheld ? "lite" : "full";
}

/** Capture size per mode: Full HD gives distant cups more pixels; 720p is lighter. */
export const CAPTURE = {
  lite: { width: 1280, height: 720 },
  full: { width: 1920, height: 1080 },
} as const;

export type UrlCheck =
  | { ok: true; url: URL; format: Exclude<UrlFormat, "auto">; guessed: boolean }
  | { ok: false; reason: string };

/** Checks an IP-camera address and picks how to play it. */
export function checkStreamUrl(raw: string, format: UrlFormat = "auto", pageSecure = true): UrlCheck {
  const text = raw.trim();
  if (!text) return { ok: false, reason: "Enter the camera's stream address." };
  if (/^rtsps?:\/\//i.test(text))
    return {
      ok: false,
      reason:
        "Browsers cannot open RTSP. Run a small bridge such as go2rtc or MediaMTX next to the camera; it turns RTSP into an HLS, MJPEG or MP4 address that works here.",
    };
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return { ok: false, reason: "That is not a web address. It should start with https:// (or http:// on a local network)." };
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return { ok: false, reason: "Only http:// and https:// streams can be opened." };
  if (url.username || url.password)
    return {
      ok: false,
      reason: "Browsers block a user name and password inside the address. Let a bridge (go2rtc, MediaMTX) log in to the camera and open the bridge's address instead.",
    };
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (pageSecure && url.protocol === "http:" && !local)
    return {
      ok: false,
      reason: "This page is secure (https), so the browser blocks http:// streams. Use an https:// address, e.g. from go2rtc or MediaMTX behind https.",
    };
  if (format !== "auto") return { ok: true, url, format, guessed: false };
  const p = (url.pathname + url.search).toLowerCase();
  const guess: Exclude<UrlFormat, "auto"> = /\.m3u8|\/hls|format=hls/.test(p)
    ? "hls"
    : /mjpe?g|video\.cgi|stream\.cgi|faststream|\/mjpg|format=mjpeg|action=stream/.test(p)
      ? "mjpeg"
      : /snapshot|\.jpe?g($|\?)|frame\.jpg|image\.jpg|\/frame\b|action=snapshot/.test(p)
        ? "snapshot"
        : "video";
  return { ok: true, url, format: guess, guessed: true };
}

/** Addresses with a secret in them are not remembered on this device. */
export function safeToRemember(url: string): boolean {
  try {
    const u = new URL(url);
    if (u.username || u.password) return false;
    return ![...u.searchParams.keys()].some((k) => /pass|pwd|token|key|secret|auth|sig/i.test(k));
  } catch {
    return false;
  }
}

/** Something a video source reports after it started. */
export type SourceEvent = { type: "lost"; reason: string } | { type: "error"; reason: string };

const CORS_HINT =
  "The camera must allow cross-origin access (CORS) for the browser to analyse it; most cameras need a bridge such as go2rtc or MediaMTX for that.";

/**
 * Plays an http(s) camera stream in `video`. Resolves once the first frame
 * is there; rejects with a reason a manager can act on. Returns a stop
 * function that releases everything.
 */
export async function attachUrl(
  video: HTMLVideoElement,
  check: Extract<UrlCheck, { ok: true }>,
  onEvent: (e: SourceEvent) => void,
): Promise<() => void> {
  const src = check.url.toString();
  const cleanups: (() => void)[] = [];
  // A fatal error before the first frame fails the start (with its reason);
  // after it, the source is reported lost.
  let started = false;
  let failStart: (e: Error) => void = () => {};
  const startFailed = new Promise<never>((_, reject) => (failStart = reject));
  startFailed.catch(() => {});
  const fatal = (reason: string) => (started ? onEvent({ type: "lost", reason }) : failStart(new Error(reason)));
  const stop = () => cleanups.splice(0).forEach((f) => f());
  const firstFrame = (timeoutMs: number) =>
    new Promise<void>((resolve, reject) => {
      const t = window.setTimeout(() => reject(new Error(`No picture arrived within ${timeoutMs / 1000} s. Check the address and that the camera is on. ${CORS_HINT}`)), timeoutMs);
      const ok = () => {
        window.clearTimeout(t);
        resolve();
      };
      if (video.readyState >= 2) ok();
      else video.addEventListener("loadeddata", ok, { once: true });
      video.addEventListener(
        "error",
        () => {
          window.clearTimeout(t);
          reject(new Error(`The stream could not be played. ${CORS_HINT}`));
        },
        { once: true },
      );
    });

  try {
    if (check.format === "mjpeg" || check.format === "snapshot") {
      // MJPEG and snapshots are images, not video: draw them onto a canvas
      // and play the canvas as a live stream.
      const img = new Image();
      img.crossOrigin = "anonymous"; // without CORS the frames could not be analysed
      const canvas = document.createElement("canvas");
      const ctx = canvas.getContext("2d")!;
      const loaded = new Promise<void>((resolve, reject) => {
        const t = window.setTimeout(() => reject(new Error(`The camera did not answer within 10 s. ${CORS_HINT}`)), 10_000);
        img.onload = () => {
          window.clearTimeout(t);
          resolve();
        };
        img.onerror = () => {
          window.clearTimeout(t);
          reject(new Error(`The camera image could not be loaded. ${CORS_HINT}`));
        };
      });
      const bust = () => `${src}${src.includes("?") ? "&" : "?"}_t=${Date.now()}`;
      img.src = check.format === "snapshot" ? bust() : src;
      await loaded;
      canvas.width = img.naturalWidth || 640;
      canvas.height = img.naturalHeight || 480;
      let alive = true;
      let failures = 0;
      const draw = () => {
        if (!alive) return;
        try {
          if (img.naturalWidth && (img.naturalWidth !== canvas.width || img.naturalHeight !== canvas.height)) {
            canvas.width = img.naturalWidth;
            canvas.height = img.naturalHeight;
          }
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        } catch {
          /* a frame mid-decode: skip it */
        }
      };
      const drawTimer = window.setInterval(draw, 1000 / 15);
      let snapTimer = 0;
      if (check.format === "snapshot") {
        // A snapshot address gives one picture per request: ask once a second.
        img.onload = () => {
          failures = 0;
          draw();
        };
        img.onerror = () => {
          if (++failures === 5) onEvent({ type: "lost", reason: "The camera stopped answering." });
        };
        snapTimer = window.setInterval(() => (img.src = bust()), 1000);
      } else {
        img.onerror = () => onEvent({ type: "lost", reason: "The camera stream ended or stopped answering." });
      }
      draw();
      const stream = canvas.captureStream(15);
      video.srcObject = stream;
      cleanups.push(() => {
        alive = false;
        window.clearInterval(drawTimer);
        window.clearInterval(snapTimer);
        img.onload = img.onerror = null;
        img.src = "";
        stream.getTracks().forEach((t) => t.stop());
      });
      // play() only settles once playback starts: never wait on it.
    void video.play().catch(() => {});
      await firstFrame(8000);
      started = true;
      return stop;
    }

    video.crossOrigin = "anonymous";
    video.loop = false;
    const nativeHls = video.canPlayType("application/vnd.apple.mpegurl") !== "";
    // HLS: hls.js wherever Media Source works (exact errors, low delay);
    // the browser's own player on iPhones, which have no Media Source.
    const Hls = check.format === "hls" ? (await import("hls.js")).default : null;
    if (Hls && !Hls.isSupported() && !nativeHls) throw new Error("This browser cannot play HLS streams.");
    if (Hls && Hls.isSupported()) {
      const hls = new Hls({ lowLatencyMode: true, liveSyncDurationCount: 2, xhrSetup: (xhr) => {
          xhr.withCredentials = false;
        },
      });
      hls.on(Hls.Events.ERROR, (_e, data) => {
        if (!data.fatal) return;
        const http = data.response?.code;
        fatal(
          http === 404
            ? "The stream address was not found (404). Check the address."
            : http === 401 || http === 403
              ? "The camera refused access (login needed). Let a bridge such as go2rtc log in and open its address."
              : `The stream failed (${data.details}). ${CORS_HINT}`,
        );
      });
      hls.loadSource(src);
      hls.attachMedia(video);
      cleanups.push(() => hls.destroy());
    } else {
      video.src = src;
    }
    const onEnded = () => fatal("The stream ended.");
    video.addEventListener("ended", onEnded);
    cleanups.push(() => video.removeEventListener("ended", onEnded));
    // play() only settles once playback starts: never wait on it.
    void video.play().catch(() => {});
    await Promise.race([firstFrame(15_000), startFailed]);
    started = true;
    // After it started: an error means the stream broke off.
    const onError = () => onEvent({ type: "lost", reason: "The stream broke off." });
    video.addEventListener("error", onError);
    cleanups.push(() => video.removeEventListener("error", onError));
    return stop;
  } catch (e) {
    stop();
    throw e;
  }
}

/** Plays a local video file (looped). Returns a stop function. */
export async function attachFile(video: HTMLVideoElement, file: File): Promise<() => void> {
  if (!file.type.startsWith("video/") && !/\.(mp4|webm|mov|m4v|ogv|mkv)$/i.test(file.name))
    throw new Error("That is not a video file. Choose an .mp4, .webm or .mov recording.");
  const url = URL.createObjectURL(file);
  video.removeAttribute("crossorigin");
  video.loop = true;
  video.src = url;
  const stop = () => URL.revokeObjectURL(url);
  try {
    await new Promise<void>((resolve, reject) => {
      video.addEventListener("loadeddata", () => resolve(), { once: true });
      video.addEventListener("error", () => reject(new Error("This browser cannot play that video format. Try an .mp4 (H.264) file.")), { once: true });
    });
    // play() only settles once playback starts: never wait on it.
    void video.play().catch(() => {});
    return stop;
  } catch (e) {
    stop();
    throw e;
  }
}
