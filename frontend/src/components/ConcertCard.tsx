import { motion } from 'framer-motion';
import { ArrowUpRight, CalendarDays, MapPin } from 'lucide-react';
import { Link } from 'react-router-dom';
import { formatEventTime, getDateBadge } from '../utils/date';
import { formatMoney } from '../utils/currency';
import { getConcertAvailability } from '../utils/ticket';
import type { Concert, TicketCatalogResponse } from '../types/concert';
import { StatusPill } from './ui/StatusPill';

interface ConcertCardProps {
  concert: Concert;
  catalog?: TicketCatalogResponse;
  index?: number;
  /** Disables the scroll-reveal animation when rendered inside a transition. */
  animateIn?: boolean;
}

export function getStartingPriceCents(catalog: TicketCatalogResponse): number | null {
  if (catalog.tiers.length === 0) return null;
  const selectable = catalog.tiers.filter((tier) => tier.status !== 'sold_out');
  const pool = selectable.length > 0 ? selectable : catalog.tiers;
  return Math.min(...pool.map((tier) => tier.priceCents));
}

export function ConcertCard({ concert, catalog, index = 0, animateIn = true }: ConcertCardProps) {
  const date = getDateBadge(concert.startsAt);
  const availability = catalog ? getConcertAvailability(catalog.tiers) : null;
  const startingPriceCents = catalog ? getStartingPriceCents(catalog) : null;
  const currency = catalog?.currency ?? concert.currency;
  const detailsPath = `/concerts/${concert.slug}`;

  return (
    <motion.article
      layout
      initial={animateIn ? { opacity: 0, y: 26 } : false}
      animate={animateIn ? undefined : { opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: 10, transition: { duration: 0.22 } }}
      whileInView={animateIn ? { opacity: 1, y: 0 } : undefined}
      viewport={{ once: true, margin: '-60px' }}
      transition={{ duration: 0.65, delay: Math.min(index * 0.07, 0.35), ease: [0.22, 1, 0.36, 1] }}
      whileHover={{ y: -5 }}
      className="group relative flex flex-col border border-line bg-surface transition-[border-color,box-shadow] duration-500 hover:border-[rgba(214,173,101,0.42)] hover:shadow-[0_26px_60px_-30px_rgba(0,0,0,0.85)]"
      data-testid="concert-card"
    >
      <div className="relative aspect-[4/3] overflow-hidden bg-[#0d0c0a]">
        <img
          src={concert.image}
          alt={concert.imageAlt}
          loading="lazy"
          decoding="async"
          className="h-full w-full object-cover brightness-[0.86] saturate-[0.9] transition-[transform,filter] duration-[1100ms] ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:scale-[1.055] group-hover:brightness-[0.95]"
        />
        <div className="absolute inset-0 bg-gradient-to-t from-[#11100e] via-transparent to-[rgba(8,7,6,0.45)]" />

        <div className="absolute left-4 top-4 flex flex-col items-center border border-[rgba(214,173,101,0.4)] bg-[rgba(13,12,10,0.86)] px-3 pb-2 pt-2.5 backdrop-blur-[3px]">
          <span className="text-[8.5px] font-bold uppercase tracking-[0.2em] text-gold">{date.month}</span>
          <span className="font-display text-[30px] font-medium leading-none text-cream">{date.day}</span>
          <span className="mt-1 text-[8px] font-semibold uppercase tracking-[0.18em] text-muted">{date.weekday}</span>
        </div>

        <div className="absolute right-4 top-4">
          {availability ? (
            <StatusPill tone={availability.tone} className="border-none bg-[rgba(13,12,10,0.84)] backdrop-blur-[3px]">
              {availability.label}
            </StatusPill>
          ) : (
            <span className="skeleton inline-block h-[26px] w-[92px] rounded-full" aria-hidden="true" />
          )}
        </div>

        <span className="absolute bottom-4 left-5 font-mark text-[9px] uppercase tracking-[0.26em] text-[rgba(245,240,232,0.72)]">
          Night {String(index + 1).padStart(2, '0')} · {concert.category}
        </span>
      </div>

      <div className="flex flex-1 flex-col px-6 pb-6 pt-5">
        <h3 className="font-display text-[31px] font-medium leading-[1.05] text-cream">
          <Link
            to={detailsPath}
            className="outline-none after:absolute after:inset-0 after:z-10 focus-visible:after:outline focus-visible:after:outline-2 focus-visible:after:outline-offset-4 focus-visible:after:outline-gold"
          >
            {concert.title}
          </Link>
        </h3>
        <p className="mt-1.5 text-[11px] font-semibold uppercase tracking-[0.2em] text-gold/90">
          {concert.artist}
        </p>

        <div className="mt-5 space-y-2 text-[12.5px] text-muted">
          <p className="flex items-center gap-2.5">
            <CalendarDays size={14} className="shrink-0 text-sandstone/80" aria-hidden="true" />
            <span>
              {date.weekday}, {date.month} {date.day}, {date.year} · {formatEventTime(concert.startsAt)}
            </span>
          </p>
          <p className="flex items-center gap-2.5">
            <MapPin size={14} className="shrink-0 text-sandstone/80" aria-hidden="true" />
            <span>
              {concert.venue.name}, {concert.venue.city}
            </span>
          </p>
        </div>

        <div className="mt-6 flex items-end justify-between gap-4 border-t border-line pt-5">
          <div>
            <span className="block text-[9px] font-bold uppercase tracking-[0.2em] text-muted-2">Starting at</span>
            {startingPriceCents !== null ? (
              <span className="mt-0.5 flex items-baseline gap-1.5">
                <span className="font-display text-[28px] font-medium leading-none text-cream">
                  {formatMoney(startingPriceCents, currency)}
                </span>
                <span className="text-[10px] font-semibold uppercase tracking-[0.12em] text-muted-2">
                  {currency}
                </span>
              </span>
            ) : (
              <span className="skeleton mt-1.5 block h-[24px] w-[68px]" aria-hidden="true" />
            )}
          </div>
          <span className="btn btn-outline-gold btn-sm pointer-events-none relative z-20" aria-hidden="true">
            View Tickets
            <ArrowUpRight size={14} aria-hidden="true" />
          </span>
        </div>
      </div>
    </motion.article>
  );
}
