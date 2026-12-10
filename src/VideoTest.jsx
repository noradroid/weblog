import React, { useEffect, useRef, useState } from "react";

const PRESETS = [
  { id: "480", label: "480p · 1 Mbps", edge: 854, vbps: 1_000_000, abps: 96_000 },
  { id: "720", label: "720p · 2 Mbps", edge: 1280, vbps: 2_000_000, abps: 96_000 },
  { id: "1080", label: "1080p · 4 Mbps", edge: 1920, vbps: 4_000_000, abps: 128_000 },
];
const DEFAULT_PRESET = "720";

const METHODS = [
  {
    id: "webcodecs",
    name: "WebCodecs (Mediabunny)",
    badge: "Integrated",
    summary: "Uses the browser's built-in, usually hardware-accelerated, video decoder and encoder through the Mediabunny library.",
    how: [
      ["Demux", "Mediabunny, written in plain JavaScript, parses the container (MP4, MOV, WebM…). It reads the file in small chunks straight from disk and pulls out the compressed packets of each track with their timestamps, so the whole file is never loaded into memory."],
      ["Decode", "Each video packet is fed to the browser's VideoDecoder (WebCodecs). The browser hands it to the operating system's media stack (Media Foundation on Windows, VideoToolbox on Apple, MediaCodec on Android), which usually decodes on the GPU's dedicated video block. Out come raw VideoFrames."],
      ["Resize", "Frames are scaled so the longer edge fits the preset (for example 1920×1080 → 1280×720). That is 44% of the original pixels, so there is less to encode before bitrate even comes into play."],
      ["Encode", "Frames go to VideoEncoder, configured as H.264 (avc) at the preset bitrate (or ~70% of the source's, if that's lower) with a keyframe every 5 s. Again, this is usually the hardware encoder. Audio takes the same path: AudioDecoder, then AudioEncoder to AAC (Opus where AAC isn't available)."],
      ["Mux", "Mediabunny writes the encoded chunks into a new MP4. With fastStart: 'in-memory', the index (the moov box) goes at the front of the file, so a browser can start playing before the download finishes."],
      ["Result", "The finished MP4 sits in memory as a Blob, ready to upload. Packets are streamed through decode → encode, so only a few frames are held in memory at a time."],
    ],
    code: (p, box) => `await Conversion.init({
  input:  new Input({ source: new BlobSource(file), formats: ALL_FORMATS }),
  output: new Output({ format: new Mp4OutputFormat({ fastStart: "in-memory" }), target: new BufferTarget() }),
  video: { width: ${box?.width ?? "…"}, height: ${box?.height ?? "…"}, codec: "avc", quality: new Quality({ bitrate: ${p.vbps} }) },
  audio: { codec: "aac", quality: new Quality({ bitrate: ${p.abps} }) },
})`,
    pros: [
      "Fast: usually several times faster than real time on hardware encoders",
      "Modest library (~210 KB gzipped), loaded only when a video is picked",
      "No server, no cost, and the file never leaves the device",
      "Output is H.264 + AAC MP4 with fast start, so it plays everywhere and streams progressively",
    ],
    cons: [
      "Needs WebCodecs: Chrome/Edge 94+, Safari 16.4+, Firefox 130+ desktop",
      "Speed depends on the device; without a hardware encoder it is roughly real time",
      "Some browsers can't encode AAC (Firefox), so audio falls back to Opus",
      "The user must keep the tab open and in the foreground while it runs",
    ],
    expect: "~85–95% smaller than typical phone footage at 720p",
  },
  {
    id: "ffmpeg",
    name: "ffmpeg.wasm",
    badge: "Not integrated",
    removed: "Package removed. Tested on desktop Chrome: a 30.7 MB 1080p clip became 2.5 MB (−92%) in 33 s, 0.3× real time, versus 1.3 s with WebCodecs.",
    summary: "Runs real ffmpeg (libx264) compiled to WebAssembly, single-threaded, entirely on the CPU.",
    how: [
      ["Load", "ffmpeg's C source (libavformat, libavcodec, libswscale, libx264) is compiled with Emscripten into one ~31 MB .wasm file. It is downloaded once and started inside a Web Worker so the page stays responsive."],
      ["Copy in", "WebAssembly can't read your disk, so the whole file is copied into Emscripten's in-memory filesystem (MEMFS) inside the WebAssembly heap. This is why large or 4K files can run out of memory."],
      ["Decode", "libavcodec decodes H.264/HEVC in software, one frame at a time on one CPU thread. It never touches the GPU or the hardware video blocks: WebAssembly can only do general-purpose computation."],
      ["Resize", "swscale scales each frame to the target size, again on the CPU."],
      ["Encode", "libx264 encodes with the 'veryfast' preset at the target average bitrate, with -maxrate/-bufsize capping the peaks. The native AAC encoder handles audio. x264 is excellent per bit but very CPU-heavy, and running as WebAssembly on a single thread it is many times slower than native ffmpeg."],
      ["Mux + copy out", "The MP4 muxer writes the file, then +faststart rewrites it with the index at the front. The result is copied out of MEMFS into a Blob."],
    ],
    code: (p, box) => `ffmpeg -i input.mp4 -vf scale=${box ? `${box.width}:${box.height}` : "W:H"} \\
  -c:v libx264 -preset veryfast -b:v ${p.vbps / 1000}k -maxrate ${p.vbps / 1000}k -bufsize ${p.vbps / 500}k \\
  -c:a aac -b:a ${p.abps / 1000}k -movflags +faststart out.mp4`,
    pros: [
      "Full ffmpeg: any codec, filter or container option",
      "Same output on every browser, with no dependence on hardware encoders",
      "Very good compression per bit (libx264)",
    ],
    cons: [
      "~31 MB core download the first time (from the unpkg CDN)",
      "Roughly 10–50× slower than WebCodecs; minutes for a 1-minute clip",
      "The whole file is held in WebAssembly memory, so large or 4K files can crash the tab",
      "Multi-threaded builds need COOP/COEP headers, which break third-party embeds",
    ],
    expect: "Same target as WebCodecs, often a few % smaller at equal bitrate",
  },
];

const INFO_METHODS = [
  {
    name: "Mux / Cloudflare Stream",
    badge: "Later, if needed",
    summary: "Upload the original, and a managed service transcodes it into adaptive HLS with thumbnails.",
    how: [
      ["Upload", "Your backend asks the provider for a one-time direct-upload URL. The browser sends the original file straight to the provider, usually as a resumable upload."],
      ["Transcode", "The provider's servers decode the original and encode a ladder of renditions, for example 360p, 540p, 720p and 1080p, each at its own bitrate, using fast native encoders."],
      ["Segment", "Each rendition is cut into short segments of a few seconds, and listed in HLS playlists (.m3u8): one master playlist pointing to one playlist per rendition."],
      ["Deliver", "Segments are served from the provider's CDN. The player (Safari natively, hls.js elsewhere) measures the viewer's bandwidth and switches renditions between segments, so playback adapts instead of stalling."],
      ["Extras", "Thumbnails, poster frames, animated previews and view analytics come from the same pipeline through URL parameters or an API."],
    ],
    pros: [
      "Adaptive streaming: each viewer gets the quality their connection can handle",
      "Thumbnails, posters and analytics included",
      "No work on the user's device",
    ],
    cons: [
      "Paid: roughly $1–5 per 1,000 minutes stored, plus delivery",
      "The full-size original still has to be uploaded",
      "A third vendor next to Vercel and Supabase",
    ],
    expect: "Storage depends on the provider; delivery is adaptive, typically 70–95% less egress than raw originals",
    why: "Not testable here: it needs an upload to the provider's servers.",
  },
  {
    name: "Supabase Edge Function + ffmpeg",
    badge: "Not viable",
    summary: "Transcode on the server after upload.",
    how: [
      ["Trigger", "The original is uploaded to Storage, then a webhook or the client calls an Edge Function with the file's path."],
      ["Runtime", "Edge Functions run in Deno isolates: short-lived sandboxes with a small CPU-time budget per request, a few hundred MB of memory, and no way to run native binaries such as ffmpeg."],
      ["The catch", "The only ffmpeg available there is the same WebAssembly build as above. It already ran at 0.3× real time on a desktop CPU, so even a short clip exceeds the CPU-time and memory limits."],
      ["What works instead", "Server-side transcoding needs a long-running worker with native ffmpeg, such as a container on Fly.io or Cloud Run that watches a queue. That is a separate service to run, which is what Mux and Stream sell."],
    ],
    pros: ["Would work the same on every device"],
    cons: [
      "Edge Functions have strict CPU-time and memory limits, far too small for ffmpeg video encoding",
      "The full-size original still has to be uploaded first",
    ],
    expect: "n/a",
    why: "Not testable here, and not possible within Edge Function limits.",
  },
];

function fitBox(w, h, edge) {
  const s = Math.min(1, edge / Math.max(w, h));
  const even = (n) => Math.max(2, Math.round((n * s) / 2) * 2);
  return { width: even(w), height: even(h) };
}

async function probe(blob) {
  const mb = await import("mediabunny");
  const input = new mb.Input({ source: new mb.BlobSource(blob), formats: mb.ALL_FORMATS });
  try {
    const v = await input.getPrimaryVideoTrack();
    const a = await input.getPrimaryAudioTrack();
    const duration = await input.computeDuration();
    return {
      size: blob.size,
      width: v?.displayWidth ?? null,
      height: v?.displayHeight ?? null,
      vcodec: v?.codec ?? null,
      acodec: a?.codec ?? null,
      duration,
      bitrate: duration ? (blob.size * 8) / duration : null,
    };
  } finally {
    input.dispose();
  }
}

async function runWebCodecs(file, src, preset, onProgress, setCancel) {
  if (typeof VideoEncoder === "undefined") throw new Error("This browser has no WebCodecs VideoEncoder.");
  const mb = await import("mediabunny");
  const notes = [];
  const acodec = (await mb.canEncodeAudio("aac")) ? "aac" : "opus";
  if (acodec !== "aac") notes.push("This browser can't encode AAC, so audio was encoded as Opus.");
  const input = new mb.Input({ source: new mb.BlobSource(file), formats: mb.ALL_FORMATS });
  const output = new mb.Output({
    format: new mb.Mp4OutputFormat({ fastStart: "in-memory" }),
    target: new mb.BufferTarget(),
  });
  try {
    const box = fitBox(src.width, src.height, preset.edge);
    const conversion = await mb.Conversion.init({
      input, output, tracks: "primary",
      video: { ...box, fit: "fill", codec: "avc", quality: new mb.Quality({ bitrate: preset.vbps }), forceTranscode: true },
      audio: { codec: acodec, quality: new mb.Quality({ bitrate: preset.abps }), forceTranscode: true },
    });
    for (const d of conversion.discardedTracks) notes.push(`${d.track.type} track dropped: ${d.reason.replaceAll("_", " ")}`);
    if (!conversion.isValid) throw new Error(`Can't convert this file here. ${notes.join("; ")}`);
    conversion.onProgress = (p) => onProgress(p);
    setCancel(() => () => conversion.cancel());
    const t0 = performance.now();
    await conversion.execute();
    const ms = performance.now() - t0;
    return { blob: new Blob([output.target.buffer], { type: "video/mp4" }), ms, notes };
  } finally {
    input.dispose();
  }
}

const RUNNERS = { webcodecs: runWebCodecs };

export const fmtBytes = (n) => n == null ? "—" : n >= 1e9 ? `${(n / 1e9).toFixed(2)} GB` : n >= 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${(n / 1e3).toFixed(0)} KB`;
export const fmtRate = (n) => n == null ? "—" : n >= 1e6 ? `${(n / 1e6).toFixed(1)} Mbps` : `${(n / 1e3).toFixed(0)} kbps`;
export const fmtTime = (ms) => ms == null ? "—" : ms >= 60000 ? `${Math.floor(ms / 60000)}m ${Math.round((ms % 60000) / 1000)}s` : `${(ms / 1000).toFixed(1)} s`;
export const fmtPct = (x) => x == null ? "—" : `${x >= 0 ? "" : "+"}${Math.abs(x * 100).toFixed(0)}%`;
export const fmtRes = (i) => i?.width ? `${i.width}×${i.height}` : "—";

const SOURCE_CAP = 0.7;
const MIN_VBPS = 300_000;

function effectivePreset(p, src) {
  if (!src?.bitrate) return p;
  const audio = src.acodec ? p.abps : 0;
  const cap = Math.max(MIN_VBPS, Math.round((src.bitrate * SOURCE_CAP - audio) / 10_000) * 10_000);
  if (cap >= p.vbps) return p;
  return { ...p, vbps: cap, capped: true, label: `${p.label.split(" · ")[0]} · ${fmtRate(cap)} (capped)` };
}

function targetFor(src, preset) {
  if (!src?.duration) return null;
  const size = ((preset.vbps + preset.abps) / 8) * src.duration;
  return { size, reduction: 1 - size / src.size };
}

export const CSS = `
@import url('https://fonts.googleapis.com/css2?family=Literata:opsz,wght@7..72,400;7..72,600&family=Public+Sans:wght@400;500;600&display=swap');
.ct{--bg:#eaf0ec;--ink:#26302a;--accent:#2f6f57;--danger:#c4261d;--warn:#8a5a00;color-scheme:light;
  --ink2:color-mix(in srgb,var(--ink) 74%,var(--bg));--ink3:color-mix(in srgb,var(--ink) 58%,var(--bg));
  --rule:color-mix(in srgb,var(--ink) 15%,var(--bg));--soft:color-mix(in srgb,var(--ink) 6%,var(--bg));
  min-height:100vh;background:var(--bg);color:var(--ink);font:16px/1.5 'Public Sans',system-ui,sans-serif;-webkit-font-smoothing:antialiased}
@media (prefers-color-scheme:dark){.ct{--bg:#131d18;--ink:#dfe9e3;--accent:#7fc4a4;--danger:#ff8f86;--warn:#f0c060;color-scheme:dark}}
.ct *{box-sizing:border-box}
.ct-wrap{max-width:1040px;margin:0 auto;padding:48px 24px 96px}
.ct h1,.ct h2,.ct h3{font-family:'Literata',Georgia,serif;font-weight:600;margin:0;line-height:1.25}
.ct h1{font-size:32px}.ct h2{font-size:22px}.ct h3{font-size:15px;font-family:inherit;text-transform:uppercase;letter-spacing:.06em;color:var(--ink3)}
.ct p{margin:0}
.ct-lede{color:var(--ink2);margin-top:8px;max-width:68ch}
.ct-back{color:var(--ink3);font-size:14px;text-decoration:none}.ct-back:hover{color:var(--accent)}
.ct-rec{margin-top:28px;padding:16px 20px;border-left:3px solid var(--accent);background:var(--soft);border-radius:0 8px 8px 0}
.ct-rec strong{color:var(--accent)}
.ct-controls{margin-top:32px;display:flex;flex-wrap:wrap;gap:12px;align-items:center}
.ct-btn{font:inherit;font-weight:500;font-size:14px;border:1px solid var(--rule);background:transparent;color:var(--ink);padding:8px 14px;border-radius:6px;cursor:pointer}
.ct-btn:hover:not(:disabled){border-color:var(--accent);color:var(--accent)}
.ct-btn:disabled{opacity:.45;cursor:not-allowed}
.ct-btn.primary{background:var(--accent);border-color:var(--accent);color:var(--bg)}
.ct-btn.primary:hover:not(:disabled){color:var(--bg);filter:brightness(1.08)}
.ct-seg{display:inline-flex;border:1px solid var(--rule);border-radius:6px;overflow:hidden}
.ct-seg button{font:inherit;font-size:14px;border:0;background:transparent;color:var(--ink2);padding:8px 12px;cursor:pointer}
.ct-seg button+button{border-left:1px solid var(--rule)}
.ct-seg button[aria-pressed="true"]{background:var(--accent);color:var(--bg)}
.ct-seg button:disabled{cursor:not-allowed}
.ct-file{font-size:14px;color:var(--ink2)}
.ct-src{margin-top:16px;display:flex;flex-wrap:wrap;gap:6px 24px;font-size:14px;color:var(--ink2)}
.ct-src b{color:var(--ink);font-weight:600}
.ct-sec{margin-top:48px}
.ct-sec>h2{margin-bottom:16px}
.ct-card{border-top:1px solid var(--rule);padding:28px 0}
.ct-head{display:flex;flex-wrap:wrap;align-items:baseline;gap:8px 12px}
.ct-badge{font-size:12px;font-weight:600;padding:2px 8px;border-radius:99px;border:1px solid var(--rule);color:var(--ink2)}
.ct-badge.rec{background:var(--accent);border-color:var(--accent);color:var(--bg)}
.ct-head .ct-btn{margin-left:auto}
.ct-sum{color:var(--ink2);margin-top:6px}
.ct-pc{display:grid;grid-template-columns:1fr 1fr;gap:24px;margin-top:16px;font-size:14px}
.ct-pc ul{margin:6px 0 0;padding-left:18px;color:var(--ink2)}.ct-pc li+li{margin-top:4px}
.ct-target{margin-top:14px;font-size:14px;color:var(--ink2)}.ct-target b{color:var(--ink)}
.ct-why{margin-top:14px;font-size:14px;color:var(--ink3);font-style:italic}
.ct-how{margin-top:16px;border:1px solid var(--rule);border-radius:8px;padding:0 16px}
.ct-how summary{cursor:pointer;padding:12px 0;font-size:14px;font-weight:600;color:var(--accent)}
.ct-how ol{margin:0 0 16px;padding:0;list-style:none;counter-reset:step}
.ct-how li{counter-increment:step;position:relative;padding-left:32px;font-size:14px;color:var(--ink2)}
.ct-how li+li{margin-top:10px}
.ct-how li::before{content:counter(step);position:absolute;left:0;top:1px;width:22px;height:22px;border-radius:50%;background:var(--soft);color:var(--ink);font-size:12px;font-weight:600;display:grid;place-items:center}
.ct-how li b{color:var(--ink)}
.ct-how pre{margin:0 0 16px;padding:12px 14px;border-radius:6px;background:var(--soft);font:13px/1.5 ui-monospace,Consolas,monospace;overflow-x:auto;color:var(--ink)}
.ct-how .ct-cap{font-size:12px;font-weight:600;text-transform:uppercase;letter-spacing:.06em;color:var(--ink3);margin:0 0 6px}
.ct-primer{margin-top:32px}
.ct-primer dl{display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:16px 32px;margin:16px 0 0}
.ct-primer dt{font-weight:600}
.ct-primer dd{margin:4px 0 0;font-size:14px;color:var(--ink2)}
.ct-bar{margin-top:18px;height:6px;border-radius:3px;background:var(--soft);overflow:hidden}
.ct-bar>i{display:block;height:100%;background:var(--accent);transition:width .2s}
.ct-status{margin-top:8px;font-size:13px;color:var(--ink3);font-variant-numeric:tabular-nums}
.ct-err{margin-top:14px;font-size:14px;color:var(--danger)}
.ct-note{margin-top:8px;font-size:13px;color:var(--warn)}
.ct-cmp{display:grid;grid-template-columns:1fr 1fr;gap:16px;margin-top:20px}
.ct-cmp figure{margin:0}
.ct-cmp figcaption{font-size:13px;font-weight:600;color:var(--ink3);margin-bottom:6px;display:flex;justify-content:space-between}
.ct-cmp video{display:block;width:100%;aspect-ratio:16/9;background:#000;border-radius:8px;object-fit:contain}
.ct-noplay{display:grid;place-items:center;aspect-ratio:16/9;border-radius:8px;background:var(--soft);color:var(--ink3);font-size:13px;padding:16px;text-align:center}
.ct-table{width:100%;border-collapse:collapse;margin-top:16px;font-size:14px;font-variant-numeric:tabular-nums}
.ct-table th,.ct-table td{text-align:left;padding:7px 10px 7px 0;border-bottom:1px solid var(--rule)}
.ct-table th{font-weight:500;color:var(--ink3)}
.ct-nw{white-space:nowrap}
.ct-table td.good{color:var(--accent);font-weight:600}
.ct-table td.bad{color:var(--danger);font-weight:600}
.ct-actions{display:flex;gap:10px;margin-top:14px}
.ct-scroll{overflow-x:auto}
.ct-tabs{display:flex;gap:4px;margin:20px 0 16px;border-bottom:1px solid var(--rule)}
.ct-tabs button{font:inherit;font-weight:600;font-size:15px;background:none;border:0;border-bottom:2px solid transparent;margin-bottom:-1px;padding:10px 14px;color:var(--ink3);cursor:pointer}
.ct-tabs button[aria-selected="true"]{color:var(--accent);border-bottom-color:var(--accent)}
.ct-tabs button:hover{color:var(--ink)}
.ct-ipane{aspect-ratio:4/3;border-radius:8px;overflow:hidden;background:repeating-conic-gradient(var(--soft) 0 25%,transparent 0 50%) 0 0/16px 16px}
.ct-ipane img{display:block;width:100%;height:100%;object-fit:contain}
.ct-ipane.zoom{overflow:auto}
.ct-ipane.zoom img{width:300%;height:auto;max-width:none;object-fit:initial}
@media (max-width:700px){.ct-pc,.ct-cmp{grid-template-columns:1fr}.ct-cmp.ct-cmp-img{grid-template-columns:1fr 1fr;gap:8px}.ct-wrap{padding:32px 16px 64px}.ct-head .ct-btn{margin-left:0;width:100%;order:3}.ct-ipane{aspect-ratio:1/1}}
`;

const PRIMER = [
  ["Resolution", "Pixels per frame. 1080p is 2.07 million pixels and 720p is 0.92 million, so going down one step removes 56% of the picture data before anything else happens. On a phone screen or in a blog column, 720p is hard to tell apart from 1080p."],
  ["Bitrate", "The budget of bits per second the encoder may spend. File size ≈ bitrate × duration ÷ 8, so 2 Mbps for 60 s ≈ 15 MB, whatever the resolution. This is the main dial for size."],
  ["Why phone files are huge", "Phones encode in real time with a low-power hardware encoder and little time to think, so they use 15–50 Mbps to stay sharp. A slower or smarter encode at a lower bitrate keeps most of the visible quality."],
  ["Codec (H.264, HEVC, AV1)", "Codecs store a full keyframe every few seconds, and for the frames in between only motion and the parts that changed. Newer codecs (HEVC, AV1) need ~30–50% fewer bits for the same quality, but H.264 is the one that plays in every browser."],
  ["Container (MP4)", "The wrapper that holds the video track, audio track and an index of where every frame sits. 'Fast start' puts that index at the front of the file, so playback can begin while the rest is still downloading."],
  ["Lossy, every time", "Re-encoding always throws a little more detail away, and it can't restore what's already gone. A file that's already small (low bitrate) can get bigger and worse at the same bitrate. That's why the target bitrate is capped at ~70% of the source's, and the original is kept if the result still isn't smaller."],
];

function Primer() {
  return (
    <section className="ct-primer">
      <h2>What compression actually does</h2>
      <dl>
        {PRIMER.map(([t, d]) => <div key={t}><dt>{t}</dt><dd>{d}</dd></div>)}
      </dl>
    </section>
  );
}

export function HowItWorks({ m, code }) {
  return (
    <details className="ct-how">
      <summary>How it works ({m.how.length} steps)</summary>
      <ol>{m.how.map(([t, d]) => <li key={t}><b>{t}.</b> {d}</li>)}</ol>
      {code && (<><p className="ct-cap">What this page runs</p><pre>{code}</pre></>)}
    </details>
  );
}

export function useObjectUrl(blob) {
  const [url, setUrl] = useState(null);
  useEffect(() => {
    if (!blob) { setUrl(null); return; }
    const u = URL.createObjectURL(blob);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [blob]);
  return url;
}

function Player({ src, videoRef }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [src]);
  if (!src) return null;
  if (failed) return <div className="ct-noplay">This browser can't play this file (common for HEVC/.mov originals). The stats are still accurate.</div>;
  return <video ref={videoRef} src={src} controls playsInline muted preload="metadata" onError={() => setFailed(true)} />;
}

function Comparison({ srcUrl, outUrl }) {
  const a = useRef(null);
  const b = useRef(null);
  const playBoth = () => {
    for (const v of [a.current, b.current]) { if (v) { v.currentTime = 0; v.play().catch(() => {}); } }
  };
  return (
    <>
      <div className="ct-cmp">
        <figure><figcaption>Before</figcaption><Player src={srcUrl} videoRef={a} /></figure>
        <figure><figcaption>After</figcaption><Player src={outUrl} videoRef={b} /></figure>
      </div>
      <div className="ct-actions">
        <button className="ct-btn" onClick={playBoth}>Play both from start</button>
        <a className="ct-btn" href={outUrl} download="compressed.mp4" style={{ textDecoration: "none" }}>Download result</a>
      </div>
    </>
  );
}

function ResultTable({ src, res, preset }) {
  const out = res.info;
  const target = targetFor(src, preset);
  const reduction = 1 - out.size / src.size;
  const speed = src.duration && res.ms ? (src.duration * 1000) / res.ms : null;
  const rows = [
    ["Size", fmtBytes(src.size), fmtBytes(out.size), fmtBytes(target?.size)],
    ["Reduction", "—", fmtPct(reduction), fmtPct(target?.reduction)],
    ["Resolution", fmtRes(src), fmtRes(out), fmtRes(fitBox(src.width, src.height, preset.edge))],
    ["Bitrate", fmtRate(src.bitrate), fmtRate(out.bitrate), fmtRate(preset.vbps + preset.abps)],
    ["Codecs", `${src.vcodec ?? "?"} / ${src.acodec ?? "none"}`, `${out.vcodec ?? "?"} / ${out.acodec ?? "none"}`, "avc / aac"],
    ["Duration", fmtTime(src.duration * 1000), fmtTime(out.duration * 1000), "same"],
  ];
  return (
    <div className="ct-scroll">
      <table className="ct-table">
        <thead><tr><th></th><th>Before</th><th>After</th><th>Target</th></tr></thead>
        <tbody>
          {rows.map(([k, ...v]) => (
            <tr key={k}>
              <th>{k}</th>
              {v.map((x, i) => <td key={i} className={k === "Reduction" && i === 1 ? (reduction > 0 ? "good" : "bad") : ""}>{x}</td>)}
            </tr>
          ))}
          <tr><th>Encode time</th><td colSpan={3}>{fmtTime(res.ms)}{speed ? ` · ${speed.toFixed(1)}× real time` : ""}</td></tr>
        </tbody>
      </table>
    </div>
  );
}

function MethodCard({ m, file, src, srcUrl, preset, state, onRun, onCancel, busy }) {
  const outUrl = useObjectUrl(state?.blob);
  const target = targetFor(src, preset);
  const running = state?.status === "running";
  return (
    <article className="ct-card">
      <div className="ct-head">
        <h2>{m.name}</h2>
        <span className={`ct-badge${m.badge === "Integrated" ? " rec" : ""}`}>{m.badge}</span>
        {m.removed ? null : running
          ? <button className="ct-btn" onClick={onCancel}>Cancel</button>
          : <button className="ct-btn primary" disabled={!src || busy} onClick={onRun}>Run {preset.label}</button>}
      </div>
      <p className="ct-sum">{m.summary}</p>
      {m.removed && <p className="ct-note">{m.removed}</p>}
      <div className="ct-pc">
        <div><h3>Pros</h3><ul>{m.pros.map((x) => <li key={x}>{x}</li>)}</ul></div>
        <div><h3>Cons</h3><ul>{m.cons.map((x) => <li key={x}>{x}</li>)}</ul></div>
      </div>
      <p className="ct-target">
        Target size reduction: <b>{m.expect}</b>
        {target && <> · for this file at {preset.label}: <b>{fmtBytes(target.size)} ({fmtPct(target.reduction)} smaller)</b></>}
      </p>
      <HowItWorks m={m} code={m.removed ? null : m.code(preset, src ? fitBox(src.width, src.height, preset.edge) : null)} />
      {running && (
        <>
          <div className="ct-bar"><i style={{ width: `${(state.progress || 0) * 100}%` }} /></div>
          <p className="ct-status">{state.phase || `Encoding… ${Math.round((state.progress || 0) * 100)}% · ${fmtTime(state.elapsed)}`}</p>
        </>
      )}
      {state?.status === "error" && <p className="ct-err">{state.error}</p>}
      {state?.status === "done" && (
        <>
          {state.notes.map((n) => <p key={n} className="ct-note">{n}</p>)}
          {state.info.size >= src.size && <p className="ct-note">The result is not smaller than the original. In the app, the original would be kept.</p>}
          <ResultTable src={src} res={state} preset={state.preset} />
          <Comparison srcUrl={srcUrl} outUrl={outUrl} />
        </>
      )}
      {!file && !m.removed && <p className="ct-status">Choose a video above to run this method.</p>}
    </article>
  );
}

function Summary({ src, results }) {
  const done = METHODS.filter((m) => results[m.id]?.status === "done");
  if (done.length < 1) return null;
  return (
    <section className="ct-sec">
      <h2>Side by side</h2>
      <div className="ct-scroll">
        <table className="ct-table">
          <thead><tr><th>Method</th><th>Preset</th><th>Output</th><th>Reduction</th><th>Encode time</th><th>Speed</th></tr></thead>
          <tbody>
            {done.map((m) => {
              const r = results[m.id];
              return (
                <tr key={m.id}>
                  <th>{m.name}</th>
                  <td>{r.preset.label}</td>
                  <td>{fmtBytes(r.info.size)}</td>
                  <td className="good">{fmtPct(1 - r.info.size / src.size)}</td>
                  <td>{fmtTime(r.ms)}</td>
                  <td>{src.duration ? `${((src.duration * 1000) / r.ms).toFixed(1)}× real time` : "—"}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}

export function VideoTab() {
  const [file, setFile] = useState(null);
  const [src, setSrc] = useState(null);
  const [srcErr, setSrcErr] = useState(null);
  const [presetId, setPresetId] = useState(DEFAULT_PRESET);
  const [results, setResults] = useState({});
  const cancels = useRef({});
  const srcUrl = useObjectUrl(file);
  const basePreset = PRESETS.find((p) => p.id === presetId);
  const preset = effectivePreset(basePreset, src);
  const busy = Object.values(results).some((r) => r.status === "running");

  const pick = async (f) => {
    if (!f) return;
    setFile(f); setSrc(null); setSrcErr(null); setResults({});
    try {
      const info = await probe(f);
      if (!info.width) throw new Error("No video track found in this file.");
      setSrc(info);
    } catch (e) {
      setSrcErr(`Couldn't read this file: ${e.message}`);
    }
  };

  const patch = (id, p) => setResults((r) => ({ ...r, [id]: { ...r[id], ...p } }));

  const run = async (id) => {
    const started = performance.now();
    patch(id, { status: "running", progress: 0, phase: null, elapsed: 0, error: null, blob: null });
    const tick = setInterval(() => patch(id, { elapsed: performance.now() - started }), 250);
    let cancelled = false;
    cancels.current[id] = () => { cancelled = true; };
    try {
      const out = await RUNNERS[id](
        file, src, preset,
        (p) => patch(id, { progress: p }),
        (mk) => { const c = mk(); cancels.current[id] = () => { cancelled = true; c(); }; },
        (phase) => patch(id, { phase }),
      );
      const info = await probe(out.blob);
      patch(id, { status: "done", ...out, info, preset });
    } catch (e) {
      patch(id, { status: "error", error: cancelled ? "Cancelled." : (e?.message || String(e)) });
    } finally {
      clearInterval(tick);
      delete cancels.current[id];
    }
  };

  const runAll = async () => { for (const m of METHODS.filter((x) => RUNNERS[x.id])) await run(m.id); };

  return (
    <>
        <p className="ct-lede">
          Choose a video to compress it with each method, right here in your browser. Nothing is uploaded.
          Compare file size, encode time and quality before and after.
        </p>

        <div className="ct-rec">
          <strong>Integrated in the composer: WebCodecs (Mediabunny) at 720p · 2 Mbps.</strong>{" "}
          It is fast, free and small, and typical phone video shrinks by 85–95% (about 15 MB per minute),
          which keeps most clips under Supabase's 50 MB free-tier file limit. ffmpeg.wasm was tested for comparison and is not integrated.
          Consider Mux or Cloudflare Stream later if you need adaptive streaming.
        </div>

        <Primer />

        <div className="ct-controls">
          <label className="ct-btn primary" style={{ display: "inline-block" }}>
            {file ? "Choose another video" : "Choose a video"}
            <input type="file" accept="video/*" hidden disabled={busy} onChange={(e) => { pick(e.target.files?.[0]); e.target.value = ""; }} />
          </label>
          <div className="ct-seg" role="group" aria-label="Output preset">
            {PRESETS.map((p) => (
              <button key={p.id} aria-pressed={p.id === presetId} disabled={busy} onClick={() => setPresetId(p.id)}>{p.label}</button>
            ))}
          </div>
          <button className="ct-btn" disabled={!src || busy} onClick={runAll}>Run all methods</button>
          {file && <span className="ct-file">{file.name}</span>}
        </div>

        {srcErr && <p className="ct-err">{srcErr}</p>}
        {src && (
          <div className="ct-src">
            <span>Original: <b>{fmtBytes(src.size)}</b></span>
            <span><b>{fmtRes(src)}</b></span>
            <span><b>{fmtTime(src.duration * 1000)}</b></span>
            <span><b>{fmtRate(src.bitrate)}</b></span>
            <span>{src.vcodec ?? "?"} / {src.acodec ?? "no audio"}</span>
          </div>
        )}
        {preset.capped && (
          <p className="ct-note">
            This video is already {fmtRate(src.bitrate)}, below what {basePreset.label} would produce. Video bitrate is capped
            at {fmtRate(preset.vbps)}, about {SOURCE_CAP * 100}% of the source, so the result still gets smaller.
          </p>
        )}

        <section className="ct-sec">
          <h2>Testable in the browser</h2>
          {METHODS.map((m) => (
            <MethodCard
              key={m.id} m={m} file={file} src={src} srcUrl={srcUrl} preset={preset}
              state={results[m.id]} busy={busy}
              onRun={() => run(m.id)} onCancel={() => cancels.current[m.id]?.()}
            />
          ))}
        </section>

        <Summary src={src} results={results} />

        <section className="ct-sec">
          <h2>Server-side options</h2>
          {INFO_METHODS.map((m) => (
            <article className="ct-card" key={m.name}>
              <div className="ct-head"><h2>{m.name}</h2><span className="ct-badge">{m.badge}</span></div>
              <p className="ct-sum">{m.summary}</p>
              <div className="ct-pc">
                <div><h3>Pros</h3><ul>{m.pros.map((x) => <li key={x}>{x}</li>)}</ul></div>
                <div><h3>Cons</h3><ul>{m.cons.map((x) => <li key={x}>{x}</li>)}</ul></div>
              </div>
              <p className="ct-target">Target size reduction: <b>{m.expect}</b></p>
              <HowItWorks m={m} />
              <p className="ct-why">{m.why}</p>
            </article>
          ))}
        </section>
    </>
  );
}
