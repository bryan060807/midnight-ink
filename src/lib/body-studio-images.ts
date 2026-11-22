import sharp from 'sharp';
import { ApiError } from './errors';
import { sniffImageType } from './uploads';

export const BODY_STUDIO_MAX_UPLOAD = 10 * 1024 * 1024;
export const BODY_STUDIO_MAX_ASSET = 24 * 1024 * 1024;

/** Immutable, orientation-corrected master. Re-encoding removes EXIF; alpha and resolution survive. */
export async function normalizeBodyStudioImage(bytes: Uint8Array, mimeType: string) {
  if (!bytes.length || bytes.length > BODY_STUDIO_MAX_UPLOAD) throw new ApiError(413, 'Choose a nonempty image up to 10 MB.');
  const detected = sniffImageType(bytes);
  if (!detected || detected !== mimeType) throw new ApiError(400, 'Choose an actual JPEG, PNG, or WebP image with matching content type.');
  try {
    const source = sharp(Buffer.from(bytes), { limitInputPixels: 20_000_000, animated: false, failOn: 'warning' });
    const metadata = await source.metadata();
    if (!metadata.width || !metadata.height || (metadata.pages ?? 1) > 1) throw new Error('Invalid still image.');
    const { data, info } = await source.rotate().png().toBuffer({ resolveWithObject: true });
    if (data.length > BODY_STUDIO_MAX_ASSET) throw new ApiError(413, 'The decoded image is too large. Choose a smaller image.');
    return { bytes: data, mimeType: 'image/png', width: info.width, height: info.height, size: data.length };
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw new ApiError(400, 'This image could not be decoded safely. Use a standard still JPEG, PNG, or WebP image.');
  }
}
