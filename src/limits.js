// Set per environment to match the database settings weblog.max_image_mb / weblog.max_video_mb (README, "Limits").
const envMb = (v, fallback) => (Number(v) > 0 ? Number(v) : fallback) * 1024 * 1024;
export const MAX_IMAGE_BYTES = envMb(import.meta.env.VITE_MAX_IMAGE_MB, 10);
export const MAX_VIDEO_BYTES = envMb(import.meta.env.VITE_MAX_VIDEO_MB, 50);
export const MEDIA_TYPES = ["image/jpeg", "image/png", "image/webp", "video/mp4", "video/webm", "video/quicktime"];

const mb = (n) => `${+(n / (1024 * 1024)).toFixed(1)} MB`;

// { message, brief } when a media job result (or its estimate) would be refused by the server, else null.
// brief leaves out the numbers (shown without dev_mode).
export function limitError({ mime, size, optimized }, { estimate = false } = {}) {
  const video = mime.startsWith("video/");
  if (!MEDIA_TYPES.includes(mime)) {
    const message = video
      ? `This video type (${mime || "unknown"}) can't be uploaded. Use MP4, WebM or MOV.`
      : `This photo type (${mime || "unknown"}) can't be uploaded. Use JPEG, PNG or WebP.`;
    return { message, brief: message };
  }
  const max = video ? MAX_VIDEO_BYTES : MAX_IMAGE_BYTES;
  if (size <= max) return null;
  const what = video ? "video" : "photo";
  return {
    message: `This ${what} is too large: ${estimate ? "about " : ""}${mb(size)}${optimized ? " after optimizing" : ""}. The limit is ${mb(max)}.`,
    brief: `This ${what} is too large to upload.${video ? " Try a shorter clip." : ""}`,
  };
}
