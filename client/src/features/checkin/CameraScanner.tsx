import { Camera, CameraOff } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

import { InlineAlert } from '@/components/feedback/states';
import { Button } from '@/components/ui/button';

import { createFrameDecoder } from './qr-decoder';

type CameraState = 'idle' | 'requesting' | 'active' | 'denied' | 'unavailable' | 'error';

const SCAN_INTERVAL_MS = 200;
/** The same code is ignored for this long, so one QR held up isn't scanned 10 times. */
const REPEAT_WINDOW_MS = 4_000;

/**
 * Camera QR scanner: getUserMedia + BarcodeDetector (when available) or jsQR.
 * Scanning pauses while `paused` (e.g. a verification is in flight).
 */
export function CameraScanner({
  onCode,
  paused,
}: {
  onCode: (code: string) => void;
  paused: boolean;
}) {
  const [state, setState] = useState<CameraState>('idle');
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const timerRef = useRef<number | null>(null);
  const lastRef = useRef<{ code: string; at: number } | null>(null);
  const pausedRef = useRef(paused);
  const onCodeRef = useRef(onCode);

  useEffect(() => {
    pausedRef.current = paused;
    onCodeRef.current = onCode;
  });

  const stop = () => {
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    timerRef.current = null;
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
  };

  useEffect(() => stop, []);

  const start = async () => {
    if (!navigator.mediaDevices?.getUserMedia) {
      setState('unavailable');
      return;
    }
    setState('requesting');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' } },
        audio: false,
      });
      streamRef.current = stream;
      const video = videoRef.current;
      if (!video) return;
      video.srcObject = stream;
      await video.play();
      setState('active');
      const decode = await createFrameDecoder();
      const tick = async () => {
        if (!streamRef.current) return;
        if (!pausedRef.current && videoRef.current && canvasRef.current) {
          try {
            const code = await decode(videoRef.current, canvasRef.current);
            const now = Date.now();
            const last = lastRef.current;
            if (code && !(last && last.code === code && now - last.at < REPEAT_WINDOW_MS)) {
              lastRef.current = { code, at: now };
              onCodeRef.current(code);
            }
          } catch {
            // A bad frame is not fatal; keep scanning.
          }
        }
        timerRef.current = window.setTimeout(() => void tick(), SCAN_INTERVAL_MS);
      };
      void tick();
    } catch (err) {
      stop();
      const name = err instanceof DOMException ? err.name : '';
      setState(
        name === 'NotAllowedError' || name === 'SecurityError'
          ? 'denied'
          : name === 'NotFoundError' || name === 'OverconstrainedError'
            ? 'unavailable'
            : 'error',
      );
    }
  };

  const turnOff = () => {
    stop();
    setState('idle');
  };

  return (
    <div className="grid gap-3">
      <div className="relative aspect-square w-full overflow-hidden rounded-card bg-black/90 sm:aspect-video">
        <video
          ref={videoRef}
          className={state === 'active' ? 'size-full object-cover' : 'hidden'}
          muted
          playsInline
          aria-label="Camera preview"
        />
        <canvas ref={canvasRef} className="hidden" />
        {state === 'active' && (
          <div
            aria-hidden
            className="pointer-events-none absolute inset-[18%] rounded-xl border-2 border-white/80"
          />
        )}
        {state !== 'active' && (
          <div className="absolute inset-0 grid place-items-center p-6 text-center text-sm text-white/80">
            {state === 'requesting' ? 'Waiting for camera permission…' : 'Camera is off'}
          </div>
        )}
      </div>
      {state === 'denied' && (
        <InlineAlert variant="warning" title="Camera access was blocked">
          Allow camera access for this site in your browser settings, then try again. You can still
          type ticket IDs below.
        </InlineAlert>
      )}
      {state === 'unavailable' && (
        <InlineAlert variant="warning" title="No camera available">
          This device or browser can&apos;t open a camera (a secure https:// connection is
          required). Type ticket IDs below instead.
        </InlineAlert>
      )}
      {state === 'error' && (
        <InlineAlert variant="danger" title="The camera couldn't start">
          Close other apps using the camera and try again.
        </InlineAlert>
      )}
      <div className="flex gap-2">
        {state === 'active' ? (
          <Button variant="outline" onClick={turnOff}>
            <CameraOff aria-hidden /> Stop camera
          </Button>
        ) : (
          <Button loading={state === 'requesting'} onClick={() => void start()}>
            <Camera aria-hidden /> {state === 'idle' ? 'Start camera' : 'Try again'}
          </Button>
        )}
      </div>
    </div>
  );
}
