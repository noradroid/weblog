import { MAX_VIDEO_BYTES, limitError } from "./limits.js";

const IMAGE_EDGE = 2048;
const IMAGE_WEBP_Q = 0.8;
const IMAGE_JPEG_Q = 0.82;
const PREVIEW_EDGE = 640;
const PREVIEW_Q = 0.75;
const VIDEO_EDGE = 1280;
const VIDEO_BPS = 2_000_000;
const AUDIO_BPS = 96_000;
const SOURCE_CAP = 0.7;
const MIN_VIDEO_BPS = 300_000;
const SQUEEZE = 0.9; // a video just over the limit may drop to 90% of its usual bitrate to fit
const FIT_TARGET = 0.95; // aim under the limit, for container overhead and encoder overshoot
const POOL_SIZE = { video: 2, image: 3 }; // jobs optimizing at once, per kind

export class MediaError extends Error {
  constructor(message, brief = message) { super(message); this.brief = brief; }
}

function fit(w, h, edge) {
  const s = Math.min(1, edge / Math.max(w, h));
  return { width: Math.max(1, Math.round(w * s)), height: Math.max(1, Math.round(h * s)) };
}

function fitEven(w, h, edge) {
  const s = Math.min(1, edge / Math.max(w, h));
  const even = (n) => Math.max(2, Math.round((n * s) / 2) * 2);
  return { width: even(w), height: even(h) };
}

function makeCanvas(w, h) {
  if (typeof OffscreenCanvas !== "undefined") return new OffscreenCanvas(w, h);
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  return c;
}

const canvasToBlob = (c, type, quality) =>
  c.convertToBlob ? c.convertToBlob({ type, quality }) : new Promise((r) => c.toBlob(r, type, quality));

async function scaled(source, w, h, edge, background) {
  const box = fit(w, h, edge);
  let img = source;
  if ((box.width !== w || box.height !== h) && typeof createImageBitmap === "function") {
    try {
      img = await createImageBitmap(source, { resizeWidth: box.width, resizeHeight: box.height, resizeQuality: "high" });
    } catch { img = source; }
  }
  const canvas = makeCanvas(box.width, box.height);
  const ctx = canvas.getContext("2d");
  if (background) { ctx.fillStyle = background; ctx.fillRect(0, 0, box.width, box.height); }
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(img, 0, 0, box.width, box.height);
  if (img !== source && img.close) img.close();
  return { canvas, ...box };
}

async function encode(source, w, h, edge, quality, jpegQuality = quality) {
  const out = await scaled(source, w, h, edge, null);
  const webp = await canvasToBlob(out.canvas, "image/webp", quality);
  if (webp?.type === "image/webp") return { blob: webp, width: out.width, height: out.height };
  const flat = await scaled(out.canvas, out.width, out.height, Infinity, "#fff");
  const jpeg = await canvasToBlob(flat.canvas, "image/jpeg", jpegQuality);
  return { blob: jpeg, width: out.width, height: out.height };
}

async function processImage(file) {
  let bmp;
  try {
    bmp = await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    throw new MediaError(/heic|heif/i.test(file.type + file.name)
      ? "This browser can't read HEIC photos. Try Safari, or convert it to JPEG."
      : "This photo couldn't be read.");
  }
  try {
    const preview = await encode(bmp, bmp.width, bmp.height, PREVIEW_EDGE, PREVIEW_Q);
    if (file.type === "image/gif") {
      return { file, mime: file.type, size: file.size, width: bmp.width, height: bmp.height, preview: preview.blob, originalSize: file.size, optimized: false };
    }
    const main = await encode(bmp, bmp.width, bmp.height, IMAGE_EDGE, IMAGE_WEBP_Q, IMAGE_JPEG_Q);
    return {
      file: main.blob, mime: main.blob.type, size: main.blob.size, width: main.width, height: main.height,
      preview: preview.blob, originalSize: file.size, optimized: true,
    };
  } finally {
    bmp.close();
  }
}

const span = (trim, duration) => (trim ? Math.max(0, Math.min(trim.end, duration || trim.end) - trim.start) : duration);

function videoElementPoster(file, trim) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const v = document.createElement("video");
    v.muted = true;
    v.playsInline = true;
    v.preload = "auto";
    const done = (fn, arg) => { URL.revokeObjectURL(url); v.removeAttribute("src"); fn(arg); };
    v.onerror = () => done(reject, new MediaError("This video couldn't be read."));
    v.onloadedmetadata = () => { v.currentTime = (trim ? trim.start : 0) + Math.min(0.5, (span(trim, v.duration) || 1) / 2); };
    v.onseeked = async () => {
      try {
        const p = await encode(v, v.videoWidth, v.videoHeight, PREVIEW_EDGE, PREVIEW_Q);
        done(resolve, { preview: p.blob, width: v.videoWidth, height: v.videoHeight, duration: span(trim, v.duration) });
      } catch (e) { done(reject, e); }
    };
    v.src = url;
  });
}

const MUTE_FAILED = "The sound couldn't be removed from this video. Try another file, or turn off Mute.";
const TRIM_FAILED = "This video couldn't be trimmed in this browser. Try another browser, or undo the trim.";

async function processVideo(file, onProgress, signal, mute, trim) {
  const keepOriginal = async () => {
    const info = await videoElementPoster(file);
    return { file, mime: file.type, size: file.size, width: info.width, height: info.height, duration: info.duration, preview: info.preview, originalSize: file.size, optimized: false, muted: false };
  };
  // Muted or trimmed: the upload must differ from the original, so falling back to it is not allowed.
  const fallback = async () => {
    if (!mute && !trim) return keepOriginal();
    try {
      return await remux(file, onProgress, signal, mute, trim);
    } catch (e) {
      if (signal.aborted) throw e;
      throw new MediaError(trim ? TRIM_FAILED : MUTE_FAILED);
    }
  };
  if (typeof VideoEncoder === "undefined" || typeof VideoDecoder === "undefined") return fallback();
  let out;
  try {
    out = await transcodeVideo(file, onProgress, signal, mute, trim);
  } catch (e) {
    if (signal.aborted) throw e;
    out = null;
  }
  if (!out || (mute && !out.muted) || (trim && !out.optimized)) return fallback();
  return out;
}

// Copies the video stream as it is (re-encoding only if the container needs it), dropping the audio when
// muted and cutting to the trim (from the keyframe at or before its start). Works without WebCodecs for most MP4 and WebM files.
async function remux(file, onProgress, signal, mute, trim) {
  const mb = await import("mediabunny");
  const info = await videoElementPoster(file, trim);
  const input = new mb.Input({ source: new mb.BlobSource(file), formats: mb.ALL_FORMATS });
  try {
    const output = new mb.Output({ format: new mb.Mp4OutputFormat({ fastStart: "in-memory" }), target: new mb.BufferTarget() });
    const conversion = await mb.Conversion.init({ input, output, tracks: "primary", ...(mute && { audio: { discard: true } }), ...(trim && { trim }), showWarnings: false });
    const lost = conversion.discardedTracks.some((d) => d.reason !== "discarded_by_user" && (d.track.isVideoTrack() || !mute));
    if (!conversion.isValid || lost) throw new MediaError(trim ? TRIM_FAILED : MUTE_FAILED);
    const onAbort = () => conversion.cancel();
    signal.addEventListener("abort", onAbort);
    conversion.onProgress = (p) => onProgress(p);
    try {
      await conversion.execute();
    } finally {
      signal.removeEventListener("abort", onAbort);
    }
    if (signal.aborted) throw new DOMException("Aborted", "AbortError");
    const out = new Blob([output.target.buffer], { type: "video/mp4" });
    return { file: out, mime: "video/mp4", size: out.size, width: info.width, height: info.height, duration: info.duration, preview: info.preview, originalSize: file.size, optimized: true, muted: !!mute };
  } finally {
    input.dispose();
  }
}

// Only a file that would land just over the limit is squeezed; anything further over keeps its bitrate and is refused.
function videoBitrate(size, duration, audio) {
  const srcBps = duration ? (size * 8) / duration : Infinity;
  const abps = audio ? AUDIO_BPS : 0;
  const vbps = Math.min(VIDEO_BPS, Math.max(MIN_VIDEO_BPS, Math.round(srcBps * SOURCE_CAP - abps)));
  if (!duration || ((vbps + abps) * duration) / 8 <= MAX_VIDEO_BYTES) return vbps;
  const fit = Math.floor((MAX_VIDEO_BYTES * 8 * FIT_TARGET) / duration) - abps;
  return fit >= vbps * SQUEEZE && fit >= MIN_VIDEO_BPS ? fit : vbps;
}

// Predicts the uploaded file from the metadata alone, the way processVideo will choose it, so a file
// that will end up over the limit is refused before it is optimized. Null when it can't tell.
async function estimate(file, mute, trim) {
  if (!file.type.startsWith("video/")) return file.type === "image/gif" ? { mime: file.type, size: file.size, optimized: false } : null;
  const original = { mime: file.type, size: file.size, optimized: false };
  if (typeof VideoEncoder === "undefined" || typeof VideoDecoder === "undefined") return mute || trim ? null : original;
  const mb = await import("mediabunny");
  const input = new mb.Input({ source: new mb.BlobSource(file), formats: mb.ALL_FORMATS });
  try {
    const duration = await input.computeDuration();
    if (!duration) return null;
    const audio = !mute && Boolean(await input.getPrimaryAudioTrack().catch(() => null));
    const len = span(trim, duration);
    const srcSize = file.size * (len / duration);
    const size = Math.round(((videoBitrate(srcSize, len, audio) + (audio ? AUDIO_BPS : 0)) * len) / 8);
    // An unmuted, untrimmed re-encode that isn't smaller is thrown away for the original.
    return size < file.size || mute || trim ? { mime: "video/mp4", size, optimized: true } : original;
  } catch {
    return null;
  } finally {
    input.dispose();
  }
}

async function transcodeVideo(file, onProgress, signal, mute, trim) {
  const mb = await import("mediabunny");
  const input = new mb.Input({ source: new mb.BlobSource(file), formats: mb.ALL_FORMATS });
  try {
    const track = await input.getPrimaryVideoTrack().catch(() => null);
    if (!track || !(await track.canDecode())) return null;
    const audio = mute ? null : await input.getPrimaryAudioTrack().catch(() => null);
    const full = await input.computeDuration();
    const duration = span(trim, full);
    const srcSize = file.size * (duration / full);
    const w = track.displayWidth, h = track.displayHeight;

    const sink = new mb.CanvasSink(track);
    const frame = await sink.getCanvas((trim ? trim.start : 0) + Math.min(0.5, duration / 2)) || await sink.getCanvas(await track.getFirstTimestamp());
    if (!frame) return null;
    const preview = await encode(frame.canvas, frame.canvas.width, frame.canvas.height, PREVIEW_EDGE, PREVIEW_Q);
    if (signal.aborted) throw new DOMException("Aborted", "AbortError");

    const vbps = videoBitrate(srcSize, duration, Boolean(audio));
    const box = fitEven(w, h, VIDEO_EDGE);
    const acodec = (await mb.canEncodeAudio("aac")) ? "aac" : "opus";
    const output = new mb.Output({ format: new mb.Mp4OutputFormat({ fastStart: "in-memory" }), target: new mb.BufferTarget() });
    const conversion = await mb.Conversion.init({
      input, output, tracks: "primary",
      video: { ...box, fit: "fill", codec: "avc", quality: new mb.Quality({ bitrate: vbps }), forceTranscode: true },
      audio: mute ? { discard: true } : { codec: acodec, quality: new mb.Quality({ bitrate: AUDIO_BPS }), forceTranscode: true },
      ...(trim && { trim }),
      showWarnings: false,
    });
    const lostTrack = conversion.discardedTracks.some((d) => d.reason !== "discarded_by_user");
    const original = { file, mime: file.type, size: file.size, width: w, height: h, duration, preview: preview.blob, originalSize: file.size, optimized: false, muted: false };
    if (!conversion.isValid || lostTrack) return original;

    const onAbort = () => conversion.cancel();
    signal.addEventListener("abort", onAbort);
    conversion.onProgress = (p) => onProgress(p);
    try {
      await conversion.execute();
    } finally {
      signal.removeEventListener("abort", onAbort);
    }
    if (signal.aborted) throw new DOMException("Aborted", "AbortError");
    const out = new Blob([output.target.buffer], { type: "video/mp4" });
    const result = { file: out, mime: "video/mp4", size: out.size, width: box.width, height: box.height, duration, preview: preview.blob, originalSize: file.size, optimized: true, muted: !!mute };
    if (out.size < srcSize) return result;
    if (!mute && !trim) return original;
    // Muted or trimmed but no smaller: a plain copy of the stream is usually smaller still.
    try {
      const copy = await remux(file, () => {}, signal, mute, trim);
      return copy.size < out.size ? copy : result;
    } catch (e) {
      if (signal.aborted) throw e;
      return result;
    }
  } finally {
    input.dispose();
  }
}

const aborted = () => new DOMException("Aborted", "AbortError");
const pools = { video: { active: 0, waiting: [] }, image: { active: 0, waiting: [] } };

// Waits for a free slot in the kind's pool; resolves with a release function. Rejects if aborted while waiting.
function acquire(kind, signal) {
  const pool = pools[kind];
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(aborted());
    const release = () => { pool.active--; pool.waiting.shift()?.(); };
    const go = () => { signal.removeEventListener("abort", onAbort); pool.active++; resolve(release); };
    const onAbort = () => { pool.waiting.splice(pool.waiting.indexOf(go), 1); reject(aborted()); };
    if (pool.active < POOL_SIZE[kind]) return go();
    pool.waiting.push(go);
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

// options.mute: drop the audio track from a video (the uploaded file has no sound at all).
// options.trim: { start, end } in seconds, the part of a video to keep.
export function startMediaJob(file, { mute = false, trim = null } = {}) {
  const ctrl = new AbortController();
  const listeners = new Set();
  let state = { status: "queued", progress: 0, result: null, error: null, errorDetail: null };
  const set = (patch) => { state = { ...state, ...patch }; listeners.forEach((l) => l()); };

  const video = file.type.startsWith("video/");
  const run = async () => {
    const guess = await estimate(file, mute, trim);
    if (ctrl.signal.aborted) throw aborted();
    const early = guess && limitError(guess, { estimate: true });
    if (early) throw new MediaError(early.message, early.brief);
    const release = await acquire(video ? "video" : "image", ctrl.signal);
    let result;
    try {
      set({ status: "processing" });
      result = video ? await processVideo(file, (p) => set({ progress: p }), ctrl.signal, mute, trim) : await processImage(file);
    } finally {
      release();
    }
    if (ctrl.signal.aborted) throw aborted();
    const tooBig = limitError(result);
    if (tooBig) throw new MediaError(tooBig.message, tooBig.brief);
    return result;
  };
  const promise = run().then(
    (result) => { set({ status: "done", progress: 1, result }); return result; },
    (e) => {
      set(ctrl.signal.aborted
        ? { status: "cancelled" }
        : e instanceof MediaError
          ? { status: "error", error: e.brief, errorDetail: e.message }
          : { status: "error", error: "This file couldn't be processed.", errorDetail: e?.message || null });
      throw e;
    },
  );
  promise.catch(() => {});

  return {
    file,
    mute,
    trim,
    promise,
    cancel: () => ctrl.abort(),
    getState: () => state,
    subscribe: (fn) => { listeners.add(fn); return () => listeners.delete(fn); },
  };
}
