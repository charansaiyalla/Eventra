import { cn } from '@/lib/utils';

/*
 * Event imagery: the organizer's cover when there is one; otherwise an
 * abstract tile in the brand palette (black, warm orange-red, off-white),
 * varied deterministically by title so a grid of image-less events still
 * reads as distinct pieces rather than identical placeholders.
 */

const VARIANTS = [
  'radial-gradient(120% 90% at 15% 110%, rgb(240 82 50 / 0.75), transparent 55%), radial-gradient(70% 50% at 90% 0%, rgb(245 242 237 / 0.10), transparent), linear-gradient(160deg, #1a1a1a, #070707)',
  'radial-gradient(90% 70% at 100% 100%, rgb(240 82 50 / 0.55), transparent 60%), repeating-linear-gradient(115deg, rgb(245 242 237 / 0.05) 0 2px, transparent 2px 22px), linear-gradient(200deg, #141414, #0a0a0a)',
  'radial-gradient(60% 60% at 50% 40%, rgb(240 82 50 / 0.45), transparent 70%), radial-gradient(120% 80% at 50% 120%, rgb(120 30 20 / 0.6), transparent), linear-gradient(180deg, #111, #050505)',
  'conic-gradient(from 210deg at 70% 30%, rgb(240 82 50 / 0.5), transparent 25%, rgb(245 242 237 / 0.06) 40%, transparent 60%), linear-gradient(140deg, #181818, #080808)',
];

function hash(value: string): number {
  let h = 0;
  for (let i = 0; i < value.length; i += 1) h = (h * 31 + value.charCodeAt(i)) >>> 0;
  return h;
}

export function EventArtwork({
  title,
  src,
  className,
}: {
  title: string;
  src: string | null;
  className?: string;
}) {
  if (src) {
    return (
      <img
        src={src}
        alt=""
        loading="lazy"
        decoding="async"
        className={cn('object-cover', className)}
      />
    );
  }
  return (
    <div
      aria-hidden
      className={cn('relative', className)}
      style={{ backgroundImage: VARIANTS[hash(title) % VARIANTS.length] }}
    >
      <span className="absolute bottom-3 right-4 select-none font-heading text-6xl font-bold leading-none text-white/[0.06]">
        {title.trim().charAt(0).toUpperCase()}
      </span>
    </div>
  );
}
