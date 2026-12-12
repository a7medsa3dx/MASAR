const INPUT_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
const MAX_INPUT_BYTES = 10 * 1024 * 1024;
const MAX_INPUT_PIXELS = 24_000_000;

export async function compressPersonalCvImage(file, {
  documentRef = globalThis.document,
  decode = globalThis.createImageBitmap,
  maxBytes,
  maxSide = 720,
  mimeType = "image/jpeg",
} = {}) {
  if (!INPUT_TYPES.has(file?.type) || !file.size || file.size > MAX_INPUT_BYTES) {
    throw new Error("Invalid CV image");
  }
  const bitmap = await decode(file);
  try {
    if (!bitmap.width || !bitmap.height || bitmap.width * bitmap.height > MAX_INPUT_PIXELS) {
      throw new Error("CV image dimensions are out of range");
    }
    const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
    const canvas = documentRef.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Image compression is unavailable");
    if (mimeType === "image/jpeg") {
      context.fillStyle = "#fff";
      context.fillRect(0, 0, canvas.width, canvas.height);
    }
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    for (const quality of [0.86, 0.72, 0.55]) {
      const result = await new Promise(resolve => canvas.toBlob(resolve, mimeType, quality));
      if (result?.type === mimeType && result.size > 0 && result.size <= maxBytes) return result;
    }
    throw new Error("Compressed CV image is too large");
  } finally {
    bitmap.close();
  }
}
