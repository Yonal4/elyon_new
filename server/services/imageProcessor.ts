import sharp from 'sharp';

export const MAX_IMAGE_UPLOAD_BYTES = 5 * 1024 * 1024; // 5 MB
const MAX_INPUT_PIXELS = 40_000_000; // Guard against decompression bombs

export type SupportedImageMime = 'image/jpeg' | 'image/png' | 'image/webp' | 'image/gif';

export interface DetectedImageSignature {
  ext: 'jpg' | 'png' | 'webp' | 'gif';
  mime: SupportedImageMime;
  sharpFormat: 'jpeg' | 'png' | 'webp' | 'gif';
}

export interface SanitizedImageResult {
  buffer: Buffer;
  ext: 'jpg' | 'png' | 'webp' | 'gif';
  mime: SupportedImageMime;
  width: number;
  height: number;
  sizeBytes: number;
}

export class ImageValidationError extends Error {
  status: number;
  code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export function detectImageSignature(buf: Buffer): DetectedImageSignature | null {
  if (buf.length < 12) return null;

  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return { ext: 'jpg', mime: 'image/jpeg', sharpFormat: 'jpeg' };
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return { ext: 'png', mime: 'image/png', sharpFormat: 'png' };
  }

  // GIF87a / GIF89a
  const gifSig = buf.subarray(0, 6).toString('ascii');
  if (gifSig === 'GIF87a' || gifSig === 'GIF89a') {
    return { ext: 'gif', mime: 'image/gif', sharpFormat: 'gif' };
  }

  // WebP: RIFF....WEBP
  if (
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return { ext: 'webp', mime: 'image/webp', sharpFormat: 'webp' };
  }

  return null;
}

/**
 * Validates actual image magic bytes + pixel decode, strips all EXIF/XMP/IPTC/ICC metadata,
 * bakes orientation for static formats, and safely re-encodes into a canonical buffer.
 */
export async function validateAndSanitizeImage(
  input: Buffer,
  declaredMime?: string,
): Promise<SanitizedImageResult> {
  if (!Buffer.isBuffer(input) || input.length === 0) {
    throw new ImageValidationError(
      415,
      'unsupported_media_type',
      'Upload a JPEG, PNG, WebP, or GIF image up to 5 MB.',
    );
  }

  if (input.length > MAX_IMAGE_UPLOAD_BYTES) {
    throw new ImageValidationError(
      413,
      'payload_too_large',
      'Image must be 5 MB or smaller.',
    );
  }

  const sig = detectImageSignature(input);
  if (!sig) {
    throw new ImageValidationError(
      415,
      'unsupported_media_type',
      'Invalid image file signature. Only JPEG, PNG, WebP, and GIF images are supported.',
    );
  }

  if (declaredMime) {
    const cleanDeclared = declaredMime.split(';')[0].trim().toLowerCase();
    const mimeCompatible =
      cleanDeclared === sig.mime ||
      (cleanDeclared === 'image/jpg' && sig.mime === 'image/jpeg');
    if (cleanDeclared && !mimeCompatible) {
      throw new ImageValidationError(
        415,
        'mime_mismatch',
        'Image content does not match the declared Content-Type.',
      );
    }
  }

  const animated = sig.sharpFormat === 'gif' || sig.sharpFormat === 'webp';

  let metadata: sharp.Metadata;
  try {
    metadata = await sharp(input, {
      animated,
      limitInputPixels: MAX_INPUT_PIXELS,
      failOn: 'error',
    }).metadata();
  } catch {
    throw new ImageValidationError(
      415,
      'invalid_image_data',
      'Image file is corrupted or unreadable.',
    );
  }

  if (metadata.format !== sig.sharpFormat) {
    throw new ImageValidationError(
      415,
      'invalid_image_data',
      'Image payload format verification failed.',
    );
  }

  const width = metadata.width ?? 0;
  const height = metadata.height ?? 0;
  if (width < 1 || height < 1 || width > 20000 || height > 20000) {
    throw new ImageValidationError(
      422,
      'invalid_dimensions',
      'Image dimensions must be between 1×1 and 20,000×20,000 pixels.',
    );
  }

  // sharp strips all EXIF, XMP, IPTC, and ICC metadata unless keepMetadata/withMetadata is called.
  let pipeline = sharp(input, {
    animated,
    limitInputPixels: MAX_INPUT_PIXELS,
    failOn: 'error',
  });

  if (sig.sharpFormat !== 'gif') {
    pipeline = pipeline.rotate();
  }

  let outputBuffer: Buffer;
  let outInfo: sharp.OutputInfo;
  try {
    switch (sig.sharpFormat) {
      case 'jpeg': {
        const res = await pipeline
          .jpeg({ quality: 90, progressive: true })
          .toBuffer({ resolveWithObject: true });
        outputBuffer = res.data;
        outInfo = res.info;
        break;
      }
      case 'png': {
        const res = await pipeline
          .png({ compressionLevel: 9, palette: false })
          .toBuffer({ resolveWithObject: true });
        outputBuffer = res.data;
        outInfo = res.info;
        break;
      }
      case 'webp': {
        const res = await pipeline
          .webp({ quality: 88 })
          .toBuffer({ resolveWithObject: true });
        outputBuffer = res.data;
        outInfo = res.info;
        break;
      }
      case 'gif': {
        const res = await pipeline
          .gif()
          .toBuffer({ resolveWithObject: true });
        outputBuffer = res.data;
        outInfo = res.info;
        break;
      }
    }
  } catch {
    throw new ImageValidationError(
      415,
      'invalid_image_data',
      'Unable to re-encode image safely.',
    );
  }

  if (outputBuffer.length > MAX_IMAGE_UPLOAD_BYTES) {
    throw new ImageValidationError(
      413,
      'payload_too_large',
      'Processed image exceeds the 5 MB upload limit.',
    );
  }

  return {
    buffer: outputBuffer,
    ext: sig.ext,
    mime: sig.mime,
    width: Math.min(20000, outInfo.width || width),
    height: Math.min(20000, outInfo.height || height),
    sizeBytes: outputBuffer.length,
  };
}
