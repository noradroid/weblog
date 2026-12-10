import React, { useEffect, useRef, useState } from "react";
import { fmtBytes, fmtTime, fmtPct, fmtRes, useObjectUrl, HowItWorks } from "./VideoTest.jsx";

const PRESETS = [
  { id: "1280", label: "1280 px", edge: 1280 },
  { id: "2048", label: "2048 px", edge: 2048 },
  { id: "orig", label: "Original size", edge: Infinity },
];
const DEFAULT_PRESET = "2048";
const WEBP_Q = 0.8;
const JPEG_Q = 0.82;
const AVIF_OPTS = { quality: 50, speed: 6 };

const METHODS = [
  {
    id: "webp",
    name: "Canvas → WebP",
    badge: "Integrated",
    summary: "The browser decodes, resizes and re-encodes the photo with its own built-in image codecs. No library at all.",
    pros: [
      "Zero dependencies: a few lines of code using createImageBitmap and a canvas",
      "Fast: usually well under a second, even for a 12 MP photo",
      "WebP is ~25–35% smaller than JPEG at similar quality and displays in every current browser",
      "Strips EXIF metadata, including GPS location, as a side effect",
      "Keeps transparency",
    ],
    cons: [
      "Older Safari versions can't encode WebP and silently return PNG, so the app must check the result type and fall back to JPEG",
      "Quality settings and the encoder differ a little between browsers",
      "Can't decode HEIC outside Safari",
      "No control over advanced encoder settings",
    ],
    expect: "Typically ~85–95% smaller than a phone JPEG at 2048 px",
    how: [
      ["Decode", "createImageBitmap(file, { imageOrientation: 'from-image' }) decodes the file with the browser's built-in decoders (JPEG, PNG, WebP, AVIF, plus HEIC in Safari only) and applies the EXIF rotation, so portrait photos aren't sideways."],
      ["Resize", "A second createImageBitmap call with resizeQuality: 'high' scales the image so the longer edge fits the preset. It uses a proper multi-tap filter; drawing a 4000 px photo straight onto a small canvas can alias and look jagged."],
      ["Draw", "The bitmap is painted onto an OffscreenCanvas. A canvas holds only pixels, so all EXIF metadata (GPS location, camera model, timestamps) is dropped here."],
      ["Encode", `canvas.convertToBlob({ type: 'image/webp', quality: ${WEBP_Q} }) runs the browser's libwebp encoder. Lossy WebP is VP8 intra-frame coding: each block is predicted from its neighbours, only the difference is transformed and quantized, and quality sets how coarse that quantization is.`],
      ["Result", "A WebP Blob, ready to upload. The time shown covers decode, resize and encode together."],
    ],
    code: (box) => `const bmp = await createImageBitmap(file, { imageOrientation: "from-image" });
const small = await createImageBitmap(bmp, { resizeWidth: ${box?.width ?? "W"}, resizeHeight: ${box?.height ?? "H"}, resizeQuality: "high" });
const canvas = new OffscreenCanvas(${box?.width ?? "W"}, ${box?.height ?? "H"});
canvas.getContext("2d").drawImage(small, 0, 0);
const blob = await canvas.convertToBlob({ type: "image/webp", quality: ${WEBP_Q} });`,
  },
  {
    id: "jpeg",
    name: "Canvas → JPEG",
    badge: "Integrated (fallback)",
    summary: "The same pipeline, encoding to JPEG: the format every device and tool understands.",
    pros: [
      "Encodes and decodes everywhere, including old browsers, email clients and image tools",
      "As fast as WebP, with no dependencies",
      "Also strips EXIF and GPS",
    ],
    cons: [
      "~25–35% bigger than WebP at similar quality",
      "No transparency: transparent areas are filled with white",
      "Blocky artefacts show up sooner on gradients and text at low quality",
    ],
    expect: "Typically ~80–90% smaller than a phone JPEG at 2048 px",
    how: [
      ["Decode + resize", "Same as WebP: createImageBitmap with EXIF orientation, then a high-quality resize."],
      ["Flatten", "JPEG has no alpha channel, so the canvas is filled with white before the image is drawn. Otherwise transparent pixels would turn black."],
      ["Encode", `canvas.convertToBlob({ type: 'image/jpeg', quality: ${JPEG_Q} }) runs libjpeg(-turbo). The image is converted to YCbCr, the colour channels are halved in resolution (4:2:0), each 8×8 block goes through a DCT, the coefficients are divided by quality-scaled tables (this is where detail is lost), and the result is Huffman-coded.`],
      ["Result", "A baseline JPEG Blob with no metadata."],
    ],
    code: (box) => `const canvas = new OffscreenCanvas(${box?.width ?? "W"}, ${box?.height ?? "H"});
const ctx = canvas.getContext("2d");
ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, canvas.width, canvas.height);
ctx.drawImage(small, 0, 0);
const blob = await canvas.convertToBlob({ type: "image/jpeg", quality: ${JPEG_Q} });`,
  },
  {
    id: "avif",
    name: "AVIF (jSquash, WebAssembly)",
    badge: "Not integrated",
    removed: "Package removed. Tested on desktop Chrome: a 2.0 MB 4032×2691 photo became 120 KB (−94%) at 2048 px in 4.3 s, versus 260 KB in 0.5 s with WebP.",
    summary: "libavif with the AOM AV1 encoder, compiled to WebAssembly and run in a Web Worker.",
    pros: [
      "Smallest files: often ~30–50% smaller than WebP at similar quality",
      "Holds up well at low bitrates: soft rather than blocky",
      "Same output on every browser, because the encoder ships with the page",
      "Displays in Chrome 85+, Firefox 93+ and Safari 16+",
    ],
    cons: [
      "Slow: seconds per photo, versus milliseconds for canvas",
      "~3.5 MB WebAssembly download the first time",
      "Raw pixels are copied out of the canvas (12+ MB for a 2048 px image), so memory use is high",
      "Older devices and browsers can't display AVIF, so you'd still want a WebP/JPEG fallback",
    ],
    expect: "Typically ~90–97% smaller than a phone JPEG at 2048 px",
    how: [
      ["Decode + resize", "Same as above, then getImageData copies the raw RGBA pixels out of the canvas: 4 bytes per pixel, so 12.6 MB for 2048×1536."],
      ["Hand off", "The pixel buffer is transferred, without copying, to a Web Worker, so the page stays responsive while it encodes."],
      ["Load", "The first time, the worker downloads and compiles the ~3.5 MB libavif + libaom WebAssembly module; that time is included in the first run."],
      ["Encode", `AV1 intra-frame coding: variable block sizes up to 128×128, dozens of directional prediction modes, several transform types and in-loop filters. That is far more searching than JPEG or WebP, hence both the savings and the time. quality: ${AVIF_OPTS.quality}, speed: ${AVIF_OPTS.speed} (0 = slowest/best, 10 = fastest). Single-threaded here, because threads need cross-origin isolation headers.`],
      ["Wrap", "The AV1 frame is wrapped in a HEIF-style AVIF container and the bytes are sent back to the page as a Blob."],
    ],
    code: (box) => `// avifWorker.js
import encode from "@jsquash/avif/encode";
self.onmessage = async ({ data }) => self.postMessage(await encode(data.image, ${JSON.stringify(AVIF_OPTS)}));

// page
const image = canvas.getContext("2d").getImageData(0, 0, ${box?.width ?? "W"}, ${box?.height ?? "H"});
worker.postMessage({ image }, [image.data.buffer]);`,
  },
];

const INFO_METHODS = [
  {
    name: "Supabase Image Transformations",
    badge: "Complement, Pro plan",
    summary: "Store one image, and have Supabase resize it on the fly for each URL that asks for a different size.",
    pros: [
      "Thumbnails and feed sizes without storing extra files",
      "Automatically serves WebP to browsers that accept it",
      "Results are cached on the CDN",
    ],
    cons: [
      "Pro plan only: 100 origin images per month included, then $5 per 1,000",
      "Doesn't shrink what you store: whatever you upload is what fills your storage quota",
      "The first request for each size is slower while it's generated",
    ],
    expect: "Doesn't reduce storage; reduces egress for the sizes it serves",
    how: [
      ["Upload", "The image is uploaded to a Storage bucket as usual, ideally already compressed by one of the methods above."],
      ["Request", "Instead of the plain object URL, the page uses /storage/v1/render/image/… with ?width=640&quality=75 (or the SDK's transform option)."],
      ["Transform", "An image-processing service in front of Storage fetches the original, resizes it and re-encodes it, picking WebP when the browser's Accept header allows."],
      ["Cache", "The result is cached on the CDN, so later requests for the same size are served without reprocessing."],
    ],
    why: "Not testable here: it needs an uploaded image on a Pro project.",
  },
];

const PRIMER = [
  ["Resolution", "A 12 MP phone photo is 4032×3024. A blog column shows ~700 px wide (1,400 on a high-density screen), and 2048 px fills most screens in a lightbox. 2048×1536 is 26% of the pixels, so most of the saving comes from here."],
  ["Formats", "JPEG (1992) codes 8×8 blocks with a DCT. WebP (2010) borrows VP8 video intra-frame coding and is ~25–35% smaller. AVIF (2019) borrows AV1 and is often ~50% smaller than JPEG. All three are lossy and display in current browsers."],
  ["Quality", "The quality setting controls how coarsely detail is quantized. 0.75–0.85 is the sweet spot for photos; above ~0.9, files grow quickly for differences you can't see."],
  ["Metadata and privacy", "Phone photos carry EXIF data: camera, timestamps, and often the exact GPS location where the photo was taken. Re-encoding through a canvas drops all of it, which protects people posting from home."],
  ["HEIC", "iPhones shoot HEIC, which only Safari can decode. iOS usually converts photos to JPEG when a website asks for image/*, but a .heic file chosen on a desktop will fail outside Safari."],
  ["Transparency", "PNG, WebP and AVIF keep transparency. JPEG can't, so transparent areas are filled with a background colour."],
];

function fit(w, h, edge) {
  const s = Math.min(1, edge / Math.max(w, h));
  return { width: Math.max(1, Math.round(w * s)), height: Math.max(1, Math.round(h * s)) };
}

function makeCanvas(w, h) {
  if (typeof OffscreenCanvas !== "undefined") return new OffscreenCanvas(w, h);
  const c = document.createElement("canvas");
  c.width = w; c.height = h;
  return c;
}

const canvasToBlob = (c, type, quality) =>
  c.convertToBlob ? c.convertToBlob({ type, quality }) : new Promise((r) => c.toBlob(r, type, quality));

async function render(file, edge, background) {
  const bmp = await createImageBitmap(file, { imageOrientation: "from-image" });
  const box = fit(bmp.width, bmp.height, edge);
  let src = bmp;
  if (box.width !== bmp.width || box.height !== bmp.height) {
    try {
      src = await createImageBitmap(bmp, { resizeWidth: box.width, resizeHeight: box.height, resizeQuality: "high" });
    } catch { src = bmp; }
  }
  const canvas = makeCanvas(box.width, box.height);
  const ctx = canvas.getContext("2d");
  if (background) { ctx.fillStyle = background; ctx.fillRect(0, 0, box.width, box.height); }
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(src, 0, 0, box.width, box.height);
  if (src !== bmp) src.close();
  bmp.close();
  return { canvas, ctx, box };
}

async function runCanvas(file, preset, type, quality, background) {
  const t0 = performance.now();
  const { canvas, box } = await render(file, preset.edge, background);
  const blob = await canvasToBlob(canvas, type, quality);
  const ms = performance.now() - t0;
  const notes = blob.type !== type ? [`This browser can't encode ${type} and produced ${blob.type} instead. The app would fall back to JPEG.`] : [];
  return { blob, box, ms, notes };
}

const RUNNERS = {
  webp: (f, p) => runCanvas(f, p, "image/webp", WEBP_Q, null),
  jpeg: (f, p) => runCanvas(f, p, "image/jpeg", JPEG_Q, "#fff"),
};

async function readMeta(blob) {
  try {
    const exifr = (await import("exifr")).default;
    const m = await exifr.parse(blob, { tiff: true, gps: true, exif: true });
    if (!m) return { text: "None", gps: false };
    const parts = [];
    const gps = m.latitude != null && m.longitude != null;
    if (gps) parts.push(`GPS ${m.latitude.toFixed(4)}, ${m.longitude.toFixed(4)}`);
    if (m.Make || m.Model) parts.push([m.Make, m.Model].filter(Boolean).join(" "));
    if (m.DateTimeOriginal) parts.push(new Date(m.DateTimeOriginal).toLocaleDateString());
    return { text: parts.join(" · ") || "Some EXIF, no GPS", gps };
  } catch {
    return { text: "None", gps: false };
  }
}

async function probeImage(file) {
  const bmp = await createImageBitmap(file, { imageOrientation: "from-image" });
  const info = { size: file.size, width: bmp.width, height: bmp.height, type: file.type || "unknown" };
  bmp.close();
  info.meta = await readMeta(file);
  return info;
}

const fmtType = (t) => (t || "?").replace("image/", "").toUpperCase();
const bpp = (size, w, h) => (w && h ? `${((size * 8) / (w * h)).toFixed(2)} bits/px` : "—");
const mp = (w, h) => `${((w * h) / 1e6).toFixed(1)} MP`;
const dims = (d) => <>{fmtRes(d)} <span className="ct-nw">({mp(d.width, d.height)})</span></>;

function ImgCompare({ a, b }) {
  const [zoom, setZoom] = useState(false);
  const ra = useRef(null);
  const rb = useRef(null);
  useEffect(() => {
    if (!zoom) return;
    for (const r of [ra, rb]) {
      const el = r.current;
      if (el) { el.scrollLeft = (el.scrollWidth - el.clientWidth) / 2; el.scrollTop = (el.scrollHeight - el.clientHeight) / 2; }
    }
  }, [zoom]);
  const sync = (from, to) => () => {
    if (!to.current || !from.current) return;
    to.current.scrollLeft = from.current.scrollLeft;
    to.current.scrollTop = from.current.scrollTop;
  };
  return (
    <>
      <div className="ct-cmp ct-cmp-img">
        <figure><figcaption>Before</figcaption>
          <div ref={ra} className={`ct-ipane${zoom ? " zoom" : ""}`} onScroll={sync(ra, rb)}><img src={a} alt="Original" /></div>
        </figure>
        <figure><figcaption>After</figcaption>
          <div ref={rb} className={`ct-ipane${zoom ? " zoom" : ""}`} onScroll={sync(rb, ra)}><img src={b} alt="Compressed" /></div>
        </figure>
      </div>
      <div className="ct-actions">
        <button className="ct-btn" aria-pressed={zoom} onClick={() => setZoom((z) => !z)}>{zoom ? "Fit to frame" : "Zoom 3× to compare detail"}</button>
        <a className="ct-btn" href={b} download="compressed" style={{ textDecoration: "none" }}>Download result</a>
      </div>
      {zoom && <p className="ct-status">Scroll either image; the other follows.</p>}
    </>
  );
}

function ResultTable({ src, res }) {
  const reduction = 1 - res.blob.size / src.size;
  const rows = [
    ["Size", fmtBytes(src.size), fmtBytes(res.blob.size)],
    ["Reduction", "—", fmtPct(reduction)],
    ["Dimensions", dims(src), dims(res.box)],
    ["Format", fmtType(src.type), fmtType(res.blob.type)],
    ["Density", bpp(src.size, src.width, src.height), bpp(res.blob.size, res.box.width, res.box.height)],
    ["Metadata", src.meta.text, res.meta.text],
  ];
  return (
    <div className="ct-scroll">
      <table className="ct-table">
        <thead><tr><th></th><th>Before</th><th>After</th></tr></thead>
        <tbody>
          {rows.map(([k, x, y]) => (
            <tr key={k}>
              <th>{k}</th><td className={k === "Metadata" && src.meta.gps ? "bad" : ""}>{x}</td>
              <td className={k === "Reduction" ? (reduction > 0 ? "good" : "bad") : k === "Metadata" && src.meta.gps && !res.meta.gps ? "good" : ""}>{y}</td>
            </tr>
          ))}
          <tr><th>Time</th><td colSpan={2}>{fmtTime(res.ms)}</td></tr>
        </tbody>
      </table>
    </div>
  );
}

function MethodCard({ m, src, srcUrl, preset, state, onRun, onCancel, busy }) {
  const outUrl = useObjectUrl(state?.blob);
  const running = state?.status === "running";
  const box = src ? fit(src.width, src.height, preset.edge) : null;
  return (
    <article className="ct-card">
      <div className="ct-head">
        <h2>{m.name}</h2>
        <span className={`ct-badge${m.badge.startsWith("Integrated") ? " rec" : ""}`}>{m.badge}</span>
        {m.removed || running
          ? null
          : <button className="ct-btn primary" disabled={!src || busy} onClick={onRun}>Run {preset.label}</button>}
      </div>
      <p className="ct-sum">{m.summary}</p>
      {m.removed && <p className="ct-note">{m.removed}</p>}
      <div className="ct-pc">
        <div><h3>Pros</h3><ul>{m.pros.map((x) => <li key={x}>{x}</li>)}</ul></div>
        <div><h3>Cons</h3><ul>{m.cons.map((x) => <li key={x}>{x}</li>)}</ul></div>
      </div>
      <p className="ct-target">Target size reduction: <b>{m.expect}</b></p>
      <HowItWorks m={m} code={m.removed ? null : m.code(box)} />
      {running && <p className="ct-status">{state.phase || "Working…"} {fmtTime(state.elapsed)}</p>}
      {state?.status === "error" && <p className="ct-err">{state.error}</p>}
      {state?.status === "done" && (
        <>
          {state.notes.map((n) => <p key={n} className="ct-note">{n}</p>)}
          {state.blob.size >= src.size && <p className="ct-note">The result is not smaller than the original. In the app, the original would be kept (after stripping metadata).</p>}
          <ResultTable src={src} res={state} />
          <ImgCompare a={srcUrl} b={outUrl} />
        </>
      )}
      {!src && !m.removed && <p className="ct-status">Choose an image above to run this method.</p>}
    </article>
  );
}

function Summary({ src, results }) {
  const done = METHODS.filter((m) => results[m.id]?.status === "done");
  if (!done.length) return null;
  return (
    <section className="ct-sec">
      <h2>Side by side</h2>
      <div className="ct-scroll">
        <table className="ct-table">
          <thead><tr><th>Method</th><th>Preset</th><th>Output</th><th>Reduction</th><th>Dimensions</th><th>Time</th></tr></thead>
          <tbody>
            {done.map((m) => {
              const r = results[m.id];
              return (
                <tr key={m.id}>
                  <th>{m.name}</th><td>{r.preset.label}</td><td>{fmtBytes(r.blob.size)}</td>
                  <td className={r.blob.size < src.size ? "good" : "bad"}>{fmtPct(1 - r.blob.size / src.size)}</td>
                  <td>{fmtRes(r.box)}</td>
                  <td>{fmtTime(r.ms)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}

export function ImageTab() {
  const [file, setFile] = useState(null);
  const [src, setSrc] = useState(null);
  const [srcErr, setSrcErr] = useState(null);
  const [presetId, setPresetId] = useState(DEFAULT_PRESET);
  const [results, setResults] = useState({});
  const cancels = useRef({});
  const srcUrl = useObjectUrl(file);
  const preset = PRESETS.find((p) => p.id === presetId);
  const busy = Object.values(results).some((r) => r.status === "running");

  const pick = async (f) => {
    if (!f) return;
    setFile(f); setSrc(null); setSrcErr(null); setResults({});
    try {
      setSrc(await probeImage(f));
    } catch {
      setSrcErr(/heic|heif/i.test(f.type + f.name)
        ? "This browser can't decode HEIC. Try Safari, or a JPEG/PNG/WebP file."
        : "This browser couldn't decode that image.");
    }
  };

  const patch = (id, p) => setResults((r) => ({ ...r, [id]: { ...r[id], ...p } }));

  const run = async (id) => {
    const started = performance.now();
    patch(id, { status: "running", phase: null, elapsed: 0, error: null, blob: null });
    const tick = setInterval(() => patch(id, { elapsed: performance.now() - started }), 250);
    await new Promise((r) => setTimeout(r, 30));
    try {
      const out = await RUNNERS[id](
        file, preset,
        (mk) => { cancels.current[id] = mk(); },
        (phase) => patch(id, { phase }),
      );
      const meta = await readMeta(out.blob);
      patch(id, { status: "done", ...out, meta, preset });
    } catch (e) {
      patch(id, { status: "error", error: e?.message || String(e) });
    } finally {
      clearInterval(tick);
      delete cancels.current[id];
    }
  };

  const runAll = async () => { for (const m of METHODS.filter((x) => RUNNERS[x.id])) await run(m.id); };

  return (
    <>
      <p className="ct-lede">
        Choose a photo to compress it with each method, right here in your browser. Nothing is uploaded.
        Compare file size, time, detail and metadata before and after.
      </p>

      <div className="ct-rec">
        <strong>Integrated in the composer: Canvas → WebP at 2048 px, quality {WEBP_Q}.</strong>{" "}
        No library, well under a second, and a typical phone photo drops from 3–5 MB to a few hundred KB.
        It also strips the GPS location from the photo. Fall back to JPEG if the browser can't encode WebP.
        AVIF was tested and is not integrated: it saves more, but costs seconds per photo and a 3.5 MB download. The composer also makes a 640 px WebP preview for the feed.
      </div>

      <section className="ct-primer">
        <h2>What image compression actually does</h2>
        <dl>{PRIMER.map(([t, d]) => <div key={t}><dt>{t}</dt><dd>{d}</dd></div>)}</dl>
      </section>

      <div className="ct-controls">
        <label className="ct-btn primary" style={{ display: "inline-block" }}>
          {file ? "Choose another image" : "Choose an image"}
          <input type="file" accept="image/*" hidden disabled={busy} onChange={(e) => { pick(e.target.files?.[0]); e.target.value = ""; }} />
        </label>
        <div className="ct-seg" role="group" aria-label="Longest edge">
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
          <span><b>{fmtRes(src)}</b> ({mp(src.width, src.height)})</span>
          <span><b>{fmtType(src.type)}</b></span>
          <span>Metadata: <b>{src.meta.text}</b></span>
        </div>
      )}

      <section className="ct-sec">
        <h2>Testable in the browser</h2>
        {METHODS.map((m) => (
          <MethodCard
            key={m.id} m={m} src={src} srcUrl={srcUrl} preset={preset}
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
