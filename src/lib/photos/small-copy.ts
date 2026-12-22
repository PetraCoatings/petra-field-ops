import { toJpeg } from "./prepare";

/** Big enough to read small print, small enough to send four at once. */
const READ_EDGE = 2000;

/** A smaller JPEG of a photo, as base64. Runs on the phone. */
export async function smallCopy(photo: Blob): Promise<string> {
  const bitmap = await createImageBitmap(photo);
  try {
    const { blob } = await toJpeg(bitmap, READ_EDGE, 0.75);
    const bytes = new Uint8Array(await blob.arrayBuffer());
    let s = "";
    for (let i = 0; i < bytes.length; i += 32_768) s += String.fromCharCode(...bytes.subarray(i, i + 32_768));
    return btoa(s);
  } finally {
    bitmap.close();
  }
}
