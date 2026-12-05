import { ArrowUpRight, CalendarRange, MapPin } from 'lucide-react';
import { motion } from 'motion/react';
import { Link } from 'react-router';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';

/**
 * Public landing frame. Real discovery content (search, listings) arrives with
 * the event modules; this establishes the editorial hero composition.
 */
export function HomePage() {
  return (
    <section className="relative overflow-hidden">
      <div
        aria-hidden
        className="pointer-events-none absolute -right-40 -top-40 size-[36rem] rounded-full bg-accent/20 blur-[120px]"
      />
      <div className="container-page grid gap-12 py-20 lg:grid-cols-[1.4fr_1fr] lg:items-end lg:py-32">
        <motion.div
          initial={{ opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.5, ease: [0.16, 1, 0.3, 1] }}
          className="grid gap-8"
        >
          <p className="eyebrow">Concerts · Conferences · Club nights</p>
          <h1 className="text-display">
            Find the night
            <br />
            you'll talk about <span className="text-accent">for years.</span>
          </h1>
          <p className="max-w-xl text-lg text-muted">
            Eventra connects you with live experiences worth leaving the house for, and gives
            organizers the tools to run them flawlessly.
          </p>
          <div className="flex flex-wrap gap-3">
            <Button size="lg" variant="primary" asChild>
              <Link to="/register">Get started</Link>
            </Button>
            <Button size="lg" variant="outline" asChild>
              <Link to="/organizer">
                Host an event <ArrowUpRight aria-hidden />
              </Link>
            </Button>
          </div>
        </motion.div>

        <motion.article
          initial={{ opacity: 0, y: 24 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.6, delay: 0.1, ease: [0.16, 1, 0.3, 1] }}
          className="relative aspect-[4/5] overflow-hidden rounded-panel border border-border shadow-overlay lg:-mb-10"
          aria-label="Featured event preview"
        >
          <div
            aria-hidden
            className="absolute inset-0 bg-[radial-gradient(80%_60%_at_30%_100%,rgb(240_82_50/0.7),transparent_60%),radial-gradient(60%_40%_at_80%_10%,rgb(245_242_237/0.12),transparent),linear-gradient(180deg,#1b1b1b,#090909)]"
          />
          <div className="absolute inset-x-0 bottom-0 grid gap-3 bg-gradient-to-t from-black/90 to-transparent p-6 pt-24">
            <Badge variant="accent" className="w-fit">
              Featured
            </Badge>
            <h2 className="text-h3">Your event, front and centre</h2>
            <div className="flex flex-wrap gap-4 text-sm text-muted">
              <span className="inline-flex items-center gap-1.5">
                <CalendarRange className="size-4" aria-hidden /> Coming soon
              </span>
              <span className="inline-flex items-center gap-1.5">
                <MapPin className="size-4" aria-hidden /> Anywhere
              </span>
            </div>
          </div>
        </motion.article>
      </div>
    </section>
  );
}
