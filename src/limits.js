// Same as the server: add_media_item (c_max_image, c_max_video, mime list) and the media bucket.
export const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
export const MAX_VIDEO_BYTES = 50 * 1024 * 1024;
export const MEDIA_TYPES = ["image/jpeg", "image/png", "image/webp", "video/mp4", "video/webm", "video/quicktime"];

const mb = (n) => `${+(n / (1024 * 1024)).toFixed(1)} MB`;

// A message when a media job result (or its estimate) would be refused by the server, else null.
export function limitError({ mime, size, optimized }, { estimate = false } = {}) {
  const video = mime.startsWith("video/");
  if (!MEDIA_TYPES.includes(mime)) {
    return video
      ? `This video type (${mime || "unknown"}) can't be uploaded. Use MP4, WebM or MOV.`
      : `This photo type (${mime || "unknown"}) can't be uploaded. Use JPEG, PNG or WebP.`;
  }
  const max = video ? MAX_VIDEO_BYTES : MAX_IMAGE_BYTES;
  if (size <= max) return null;
  return `This ${video ? "video" : "photo"} is too large: ${estimate ? "about " : ""}${mb(size)}${optimized ? " after optimizing" : ""}. The limit is ${mb(max)}.`;
}
