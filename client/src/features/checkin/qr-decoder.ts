import jsQR from 'jsqr';

/** Minimal typing for the (not yet standard in TS) BarcodeDetector API. */
interface BarcodeDetectorLike {
  detect(source: CanvasImageSource): Promise<{ rawValue: string }[]>;
}
type BarcodeDetectorCtor = new (options: { formats: string[] }) => BarcodeDetectorLike;

export type FrameDecoder = (
  video: HTMLVideoElement,
  canvas: HTMLCanvasElement,
) => Promise<string | null>;

/**
 * Picks the fastest available decoder: the native BarcodeDetector (Chrome,
 * Android) when it supports QR, otherwise jsQR on a downscaled canvas frame.
 */
export async function createFrameDecoder(): Promise<FrameDecoder> {
  const Native = (
    globalThis as {
      BarcodeDetector?: BarcodeDetectorCtor & {
        getSupportedFormats?: () => Promise<string[]>;
      };
    }
  ).BarcodeDetector;
  if (Native) {
    try {
      const formats = (await Native.getSupportedFormats?.()) ?? ['qr_code'];
      if (formats.includes('qr_code')) {
        const detector = new Native({ formats: ['qr_code'] });
        return async (video) => {
          const codes = await detector.detect(video);
          return codes[0]?.rawValue ?? null;
        };
      }
    } catch {
      // fall through to jsQR
    }
  }
  return (video, canvas) => {
    const width = Math.min(video.videoWidth, 640);
    if (!width) return Promise.resolve(null);
    const height = Math.round((video.videoHeight / video.videoWidth) * width);
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return Promise.resolve(null);
    ctx.drawImage(video, 0, 0, width, height);
    const image = ctx.getImageData(0, 0, width, height);
    const found = jsQR(image.data, width, height, { inversionAttempts: 'dontInvert' });
    return Promise.resolve(found?.data ?? null);
  };
}
