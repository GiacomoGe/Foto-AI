export const MOTION_CANVAS_SIZE = 64;
export const MOTION_PIXEL_COUNT = MOTION_CANVAS_SIZE * MOTION_CANVAS_SIZE;
export const MAX_UPLOAD_SIDE = 512;
export const UPLOAD_JPEG_QUALITY = 0.65;

/**
 * Estrae un frame 64x64 in scala di grigi (luminanza BT.601) dal video.
 */
export function extractGrayscale64(
  video: HTMLVideoElement,
  canvas: HTMLCanvasElement,
  targetBuffer?: Uint8Array
): Uint8Array | null {
  if (video.readyState < 2 || video.videoWidth === 0 || video.videoHeight === 0) {
    return null;
  }

  if (canvas.width !== MOTION_CANVAS_SIZE) canvas.width = MOTION_CANVAS_SIZE;
  if (canvas.height !== MOTION_CANVAS_SIZE) canvas.height = MOTION_CANVAS_SIZE;

  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;

  ctx.drawImage(video, 0, 0, MOTION_CANVAS_SIZE, MOTION_CANVAS_SIZE);
  const { data } = ctx.getImageData(
    0,
    0,
    MOTION_CANVAS_SIZE,
    MOTION_CANVAS_SIZE
  );

  const gray = targetBuffer ?? new Uint8Array(MOTION_PIXEL_COUNT);
  for (let i = 0, p = 0; i < MOTION_PIXEL_COUNT; i++, p += 4) {
    // Luminanza intera veloce: 0.299 R + 0.587 G + 0.114 B
    gray[i] = (data[p] * 77 + data[p + 1] * 150 + data[p + 2] * 29) >> 8;
  }
  return gray;
}

/**
 * Calcola la Mean Absolute Difference (MAD) su scala 0-255 tra due buffer 64x64.
 */
export function computeMAD(a: Uint8Array, b: Uint8Array): number {
  const len = Math.min(a.length, b.length);
  if (len === 0) return 0;

  let total = 0;
  for (let i = 0; i < len; i++) {
    const diff = a[i] - b[i];
    total += diff < 0 ? -diff : diff;
  }
  return total / len;
}

/**
 * Cattura un frame ridimensionato a max 512px sul lato lungo in JPEG quality 0.65 (base64).
 */
export function captureResizedJpegBase64(
  video: HTMLVideoElement,
  canvas: HTMLCanvasElement
): string | null {
  const vw = video.videoWidth;
  const vh = video.videoHeight;
  if (video.readyState < 2 || vw === 0 || vh === 0) {
    return null;
  }

  const longSide = Math.max(vw, vh);
  const scale = longSide > MAX_UPLOAD_SIDE ? MAX_UPLOAD_SIDE / longSide : 1;
  const width = Math.max(1, Math.round(vw * scale));
  const height = Math.max(1, Math.round(vh * scale));

  canvas.width = width;
  canvas.height = height;

  const ctx = canvas.getContext("2d");
  if (!ctx) return null;

  ctx.drawImage(video, 0, 0, width, height);
  return canvas.toDataURL("image/jpeg", UPLOAD_JPEG_QUALITY);
}

/**
 * Cattura un frame a piena risoluzione dal feed video come Blob JPEG.
 */
export async function captureFullResJpegBlob(
  video: HTMLVideoElement,
  canvas: HTMLCanvasElement
): Promise<Blob | null> {
  const vw = video.videoWidth;
  const vh = video.videoHeight;
  if (video.readyState < 2 || vw === 0 || vh === 0) {
    return null;
  }

  canvas.width = vw;
  canvas.height = vh;

  const ctx = canvas.getContext("2d");
  if (!ctx) return null;

  ctx.drawImage(video, 0, 0, vw, vh);

  return new Promise<Blob | null>((resolve) => {
    canvas.toBlob((blob) => resolve(blob), "image/jpeg", 0.95);
  });
}
