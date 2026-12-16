import { motion } from 'framer-motion';
import { ArrowRight, ArrowUpRight, CalendarDays, Clock3, MapPin } from 'lucide-react';
import { Link } from 'react-router-dom';
import type { Concert, TicketCatalogResponse } from '../types/concert';
import { formatMoney } from '../utils/currency';
import { formatEventDateLong, formatEventTime } from '../utils/date';
import { TIER_META } from '../utils/ticket';

interface FeaturedConcertProps {
  concert: Concert;
  catalog?: TicketCatalogResponse;
}

export function FeaturedConcert({ concert, catalog }: FeaturedConcertProps) {
  const detailsPath = `/concerts/${concert.slug}`;
  const ticketsPath = `${detailsPath}/tickets`;
  const titleLines = concert.featuredTitleLines ?? [concert.title, ''];

  return (
    <div className="relative grid grid-cols-[minmax(0,1.02fr)_minmax(0,0.98fr)] items-center gap-16 xl:gap-24">
      {/* Poster */}
      <motion.div
        initial={{ opacity: 0, y: 30 }}
        whileInView={{ opacity: 1, y: 0 }}
        viewport={{ once: true, margin: '-80px' }}
        transition={{ duration: 0.85, ease: [0.22, 1, 0.36, 1] }}
        className="relative"
      >
        <div className="absolute -inset-5 border border-[rgba(214,173,101,0.16)]" aria-hidden="true" />
        <div className="arch-frame relative aspect-[4/5] max-h-[690px] w-full bg-[#0c0b09]">
          <img
            src={concert.image}
            alt={concert.imageAlt}
            loading="lazy"
            decoding="async"
            className="h-full w-full object-cover brightness-[0.88] saturate-[0.92]"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-[rgba(10,9,8,0.92)] via-[rgba(10,9,8,0.06)] to-[rgba(10,9,8,0.25)]" />
          <div className="absolute inset-x-0 bottom-0 p-8 xl:p-10">
            <p className="eyebrow eyebrow--plain text-[10px]">
              Season Opener · {formatEventDateLong(concert.startsAt)}
            </p>
            <p className="mt-3 font-display text-[50px] font-medium italic leading-[0.95] text-cream xl:text-[58px]">
              {concert.artist}
            </p>
            <p className="mt-3 max-w-[36ch] text-[13px] leading-relaxed text-[rgba(245,240,232,0.72)]">
              {concert.tagline}
            </p>
          </div>
        </div>
        {/* Badge sits outside the clipped arch so the curved corner never crops it */}
        <div className="absolute right-3 top-5 flex h-[74px] w-[74px] flex-col items-center justify-center rounded-full border border-[rgba(214,173,101,0.55)] bg-[rgba(15,13,11,0.92)] text-center shadow-[0_16px_36px_rgba(0,0,0,0.45)] xl:right-5 xl:top-7">
          <span className="font-mark text-[8px] uppercase tracking-[0.22em] text-gold">Night</span>
          <span className="font-display text-[32px] leading-none text-cream">I</span>
        </div>
      </motion.div>

      {/* Editorial copy */}
      <motion.div
        initial={{ opacity: 0, y: 30 }}
        whileInView={{ opacity: 1, y: 0 }}
        viewport={{ once: true, margin: '-80px' }}
        transition={{ duration: 0.85, delay: 0.12, ease: [0.22, 1, 0.36, 1] }}
        className="relative"
      >
        <span
          className="pointer-events-none absolute -right-6 -top-24 select-none font-display text-[330px] font-medium leading-none text-[rgba(214,173,101,0.055)]"
          aria-hidden="true"
        >
          I
        </span>

        <p className="eyebrow">Featured Performance</p>
        <h2 className="mt-5 font-display text-[60px] font-medium leading-[0.94] text-cream xl:text-[76px]">
          {titleLines[0]}
          {titleLines[1] ? (
            <>
              <br />
              <span className="italic text-gold-bright">{titleLines[1]}</span>
            </>
          ) : null}
        </h2>
        <p className="mt-6 max-w-[50ch] text-[16px] leading-[1.75] text-[rgba(245,240,232,0.74)]">
          {concert.shortDescription}
        </p>
        <p className="mt-3 max-w-[50ch] text-[13.5px] leading-relaxed text-muted">
          {concert.highlights.join(' · ')}
        </p>

        <dl className="mt-9 grid grid-cols-2 gap-x-8 gap-y-5 border-y border-line py-6">
          <div className="flex items-start gap-3">
            <CalendarDays size={17} className="mt-1 shrink-0 text-gold" aria-hidden="true" />
            <div>
              <dt className="text-[9.5px] font-bold uppercase tracking-[0.2em] text-muted-2">Date</dt>
              <dd className="mt-1 text-[14px] text-cream">{formatEventDateLong(concert.startsAt)}</dd>
              <dd className="text-[12px] text-muted">{formatEventTime(concert.startsAt)} · your local time</dd>
            </div>
          </div>
          <div className="flex items-start gap-3">
            <MapPin size={17} className="mt-1 shrink-0 text-gold" aria-hidden="true" />
            <div>
              <dt className="text-[9.5px] font-bold uppercase tracking-[0.2em] text-muted-2">Venue</dt>
              <dd className="mt-1 text-[14px] text-cream">{concert.venue.name}</dd>
              <dd className="text-[12px] text-muted">
                {concert.venue.city}, {concert.venue.country}
              </dd>
            </div>
          </div>
          <div className="flex items-start gap-3">
            <Clock3 size={17} className="mt-1 shrink-0 text-gold" aria-hidden="true" />
            <div>
              <dt className="text-[9.5px] font-bold uppercase tracking-[0.2em] text-muted-2">Evening</dt>
              <dd className="mt-1 text-[14px] text-cream">{concert.runtimeMinutes} minutes</dd>
              <dd className="text-[12px] text-muted">Doors open 90 minutes earlier</dd>
            </div>
          </div>
          <div className="flex items-start gap-3">
            <ArrowUpRight size={17} className="mt-1 shrink-0 text-gold" aria-hidden="true" />
            <div>
              <dt className="text-[9.5px] font-bold uppercase tracking-[0.2em] text-muted-2">Three tiers</dt>
              <dd className="mt-1 flex flex-wrap items-baseline gap-x-3 gap-y-1 text-[13px] text-cream">
                {catalog
                  ? catalog.tiers.map((tier) => (
                      <span key={tier.id} className="inline-flex items-baseline gap-1">
                        <span style={{ color: TIER_META[tier.id].accent }}>{tier.name === 'General Admission' ? 'GA' : tier.name}</span>
                        <span className="font-display text-[17px]">{formatMoney(tier.priceCents, tier.currency)}</span>
                      </span>
                    ))
                  : ['vip', 'front-row', 'ga'].map((id) => (
                      <span key={id} className="skeleton inline-block h-[16px] w-[54px]" aria-hidden="true" />
                    ))}
              </dd>
              <dd className="text-[12px] text-muted">USD · all-inclusive pricing</dd>
            </div>
          </div>
        </dl>

        <div className="mt-9 flex flex-wrap items-center gap-4">
          <Link to={ticketsPath} className="btn btn-primary btn-lg group">
            Reserve Seats
            <ArrowRight size={16} className="icon-shift" aria-hidden="true" />
          </Link>
          <Link to={detailsPath} className="btn btn-secondary btn-lg">
            Concert Details
          </Link>
        </div>
      </motion.div>
    </div>
  );
}
