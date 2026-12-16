import { motion } from 'framer-motion';
import {
  ArrowLeft,
  ArrowRight,
  CalendarDays,
  Check,
  Clock3,
  Info,
  MapPin,
  Orbit,
  ShieldCheck,
  Sparkles,
  Ticket,
  Users,
} from 'lucide-react';
import { useMemo, type CSSProperties, type ReactNode } from 'react';
import { Link, useParams } from 'react-router-dom';
import { TicketAvailability } from '../components/TicketAvailability';
import { Footer } from '../components/layout/Footer';
import { Navbar } from '../components/layout/Navbar';
import { ErrorState } from '../components/ui/ErrorState';
import { LoadingScreen } from '../components/ui/LoadingScreen';
import { useConcert } from '../hooks/useConcerts';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { usePrefersReducedMotion } from '../hooks/usePrefersReducedMotion';
import { useTicketCatalog } from '../hooks/useTicketCatalog';
import type { TicketTier } from '../types/concert';
import { cn } from '../utils/cn';
import { formatMoney } from '../utils/currency';
import {
  formatEventDateLong,
  formatEventTime,
  formatInTimeZone,
  getLocalTimeZone,
  getTimeZoneCity,
} from '../utils/date';
import { getConcertAvailability, getMaxSelectable, TIER_META } from '../utils/ticket';

function DetailFact({
  icon,
  label,
  children,
}: {
  icon: ReactNode;
  label: string;
  children: ReactNode;
}) {
  return (
    <div className="flex items-start gap-3.5">
      <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center border border-[rgba(214,173,101,0.3)] text-gold">
        {icon}
      </span>
      <div>
        <dt className="text-[9px] font-bold uppercase tracking-[0.2em] text-muted-2">{label}</dt>
        <dd className="mt-1 text-[13.5px] font-medium leading-snug text-cream">{children}</dd>
      </div>
    </div>
  );
}

function TicketTierPanel({
  tier,
  slug,
  index,
}: {
  tier: TicketTier;
  slug: string;
  index: number;
}) {
  const meta = TIER_META[tier.id];
  const soldOut = getMaxSelectable(tier) === 0;
  const style = { '--tier-accent': meta.accent } as CSSProperties;
  const ctaTo = `/concerts/${slug}/tickets?tier=${tier.id}`;

  return (
    <motion.article
      initial={{ opacity: 0, y: 24 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, margin: '-60px' }}
      transition={{ duration: 0.65, delay: index * 0.08, ease: [0.22, 1, 0.36, 1] }}
      style={style}
      className={cn(
        'relative flex flex-col border bg-surface',
        tier.id === 'vip'
          ? 'border-[rgba(214,173,101,0.42)] shadow-[0_30px_80px_-50px_rgba(214,173,101,0.5)] xl:-mt-4 xl:mb-[-16px]'
          : 'border-line',
        soldOut && 'opacity-85',
      )}
      data-testid={`details-tier-${tier.id}`}
    >
      <span className="h-[3px] w-full" style={{ backgroundColor: meta.accent }} aria-hidden="true" />
      <div className="flex flex-1 flex-col px-7 pb-7 pt-6 xl:px-8">
        <div className="flex items-center justify-between gap-3">
          <span className="font-mark text-[10px] font-semibold tracking-[0.18em] text-muted-2">
            TIER {meta.roman}
          </span>
          {tier.id === 'vip' ? (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-[rgba(214,173,101,0.35)] bg-[rgba(214,173,101,0.1)] px-2.5 py-1 text-[8.5px] font-extrabold uppercase tracking-[0.16em] text-gold-bright">
              <Sparkles size={10} aria-hidden="true" />
              Most exclusive
            </span>
          ) : null}
        </div>

        <h3 className="mt-4 font-display text-[36px] font-medium leading-none text-cream">{tier.name}</h3>
        <p className="mt-2 text-[9.5px] font-bold uppercase tracking-[0.18em]" style={{ color: meta.accent }}>
          {meta.zonePosition}
        </p>

        <div className="mt-6 flex items-baseline gap-2">
          <span className="font-display text-[58px] font-medium leading-none text-cream">
            {formatMoney(tier.priceCents, tier.currency)}
          </span>
          <span className="text-[10.5px] font-semibold uppercase tracking-[0.14em] text-muted-2">
            {tier.currency} / ticket
          </span>
        </div>

        <p className="mt-4 min-h-[44px] text-[13.5px] leading-[1.65] text-[rgba(245,240,232,0.74)]">{tier.description}</p>

        <div className="mt-5 border-y border-line py-4">
          <TicketAvailability tier={tier} />
        </div>

        <ul className="mt-5 flex-1 space-y-2.5">
          {tier.perks.map((perk) => (
            <li key={perk} className="flex items-start gap-2.5 text-[12.5px] leading-relaxed text-muted">
              <Check size={14} className="mt-[3px] shrink-0" style={{ color: meta.accent }} aria-hidden="true" />
              {perk}
            </li>
          ))}
        </ul>

        <Link
          to={soldOut ? `/concerts/${slug}/tickets` : ctaTo}
          className={cn(
            'btn btn-block mt-7',
            soldOut ? 'btn-surface pointer-events-none opacity-50' : tier.id === 'vip' ? 'btn-primary' : 'btn-outline-gold',
          )}
          aria-disabled={soldOut}
          tabIndex={soldOut ? -1 : undefined}
          data-testid={`details-select-${tier.id}`}
        >
          {soldOut ? 'Sold Out' : `Select ${tier.name === 'General Admission' ? 'GA' : tier.name}`}
          {!soldOut ? <ArrowRight size={14} aria-hidden="true" /> : null}
        </Link>
        {soldOut ? (
          <p className="mt-2.5 text-center text-[10.5px] text-muted-2">
            This tier is unavailable — other tiers may still be open.
          </p>
        ) : (
          <p className="mt-2.5 text-center text-[10.5px] text-muted-2">
            Up to {tier.maxPerOrder} tickets per order · Focuses this zone in 3D
          </p>
        )}
      </div>
    </motion.article>
  );
}

export default function ConcertDetailsPage() {
  const { slug } = useParams<{ slug: string }>();
  const reducedMotion = usePrefersReducedMotion();
  const { data: concert, loading, error, retry } = useConcert(slug);
  const {
    catalog,
    loading: catalogLoading,
    error: catalogError,
    refresh: refreshCatalog,
  } = useTicketCatalog(concert?.id, { live: true });

  useDocumentTitle(concert ? `${concert.title} — ${concert.artist}` : undefined);

  const priceRange = useMemo(() => {
    if (!catalog || catalog.tiers.length === 0) return null;
    const prices = catalog.tiers.map((tier) => tier.priceCents);
    return { min: Math.min(...prices), max: Math.max(...prices) };
  }, [catalog]);

  const scrollToTickets = () => {
    document.getElementById('tickets')?.scrollIntoView({
      behavior: reducedMotion ? 'auto' : 'smooth',
      block: 'start',
    });
  };

  if (loading) {
    return (
      <>
        <Navbar />
        <LoadingScreen message="Setting the stage" />
      </>
    );
  }

  if (error || !concert) {
    return (
      <div className="min-h-screen bg-ink">
        <Navbar />
        <div className="container-x">
          <ErrorState
            variant="page"
            title="This performance could not be found"
            message={error?.message ?? 'The concert you are looking for may have ended or moved.'}
            code={error?.code}
            onRetry={error?.code === 'EVENT_NOT_FOUND' ? undefined : retry}
            action={
              <Link to="/#concerts" className="btn btn-primary btn-sm">
                Browse all concerts
              </Link>
            }
          />
        </div>
        <Footer />
      </div>
    );
  }

  const availability = catalog ? getConcertAvailability(catalog.tiers) : null;
  const localZone = getLocalTimeZone();
  const venueZoneCity = getTimeZoneCity(concert.venue.timezone);

  return (
    <div className="min-h-screen bg-ink">
      <Navbar />

      <main>
        {/* Breadcrumb */}
        <div className="border-b border-line bg-[#0f0e0c]">
          <div className="container-x flex h-12 items-center justify-between text-[10.5px] font-semibold uppercase tracking-[0.16em] text-muted-2">
            <Link
              to="/#concerts"
              className="inline-flex items-center gap-2 text-muted transition-colors hover:text-gold"
            >
              <ArrowLeft size={13} aria-hidden="true" />
              All Concerts
            </Link>
            <span className="hidden items-center gap-2 sm:inline-flex">
              2027 Season <span className="text-muted-2">/</span>{' '}
              <span className="text-gold">{concert.category}</span>
            </span>
          </div>
        </div>

        {/* ============================== HERO ============================== */}
        <section className="relative overflow-hidden pb-14 pt-10 xl:pb-16 xl:pt-12">
          <div
            className="pointer-events-none absolute inset-x-0 top-0 h-[520px] bg-[radial-gradient(ellipse_50%_70%_at_25%_10%,rgba(214,173,101,0.11),transparent_70%)]"
            aria-hidden="true"
          />
          <div className="container-x relative grid grid-cols-[minmax(0,0.95fr)_minmax(0,1.05fr)] items-center gap-16 xl:gap-20">
            {/* Artwork */}
            <motion.div
              initial={{ opacity: 0, y: 26 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.85, ease: [0.22, 1, 0.36, 1] }}
              className="relative"
            >
              <div className="absolute -inset-4 border border-[rgba(214,173,101,0.18)]" aria-hidden="true" />
              <div className="arch-frame relative aspect-[4/5] max-h-[630px] w-full overflow-hidden bg-[#0c0b09]">
                <img
                  src={concert.image}
                  alt={concert.imageAlt}
                  className="h-full w-full object-cover brightness-[0.88] saturate-[0.9]"
                />
                <div className="absolute inset-0 bg-[linear-gradient(180deg,rgba(10,9,8,0.18)_0%,transparent_35%,rgba(10,9,8,0.92)_100%)]" />
                <div className="absolute inset-x-0 bottom-0 flex items-end justify-between gap-4 p-8">
                  <div>
                    <p className="eyebrow eyebrow--plain text-[9.5px]">Live at {concert.venue.name}</p>
                    <p className="mt-2 font-display text-[34px] font-medium italic leading-none text-cream">
                      {concert.artist}
                    </p>
                  </div>
                  <span className="border border-[rgba(214,173,101,0.45)] bg-[rgba(11,10,8,0.6)] px-3 py-2 text-center font-mark text-[9px] uppercase tracking-[0.2em] text-gold backdrop-blur-[3px]">
                    {concert.category}
                  </span>
                </div>
              </div>
            </motion.div>

            {/* Details */}
            <motion.div
              initial={{ opacity: 0, y: 26 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.85, delay: 0.1, ease: [0.22, 1, 0.36, 1] }}
            >
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                <p className="eyebrow">
                  {concert.category} · {formatEventDateLong(concert.startsAt)}
                </p>
                {availability ? (
                  <span
                    className={cn(
                      'status-pill',
                      availability.tone === 'positive'
                        ? 'status-pill--positive'
                        : availability.tone === 'warning'
                          ? 'status-pill--warning'
                          : 'status-pill--neutral',
                    )}
                  >
                    <span className="status-dot" aria-hidden="true" />
                    {availability.label}
                  </span>
                ) : null}
              </div>

              <h1 className="mt-5 font-display text-[62px] font-medium leading-[0.92] tracking-[-0.02em] text-cream xl:text-[76px]">
                {concert.title}
              </h1>

              <div className="mt-4 flex items-center gap-3.5">
                <img
                  src={concert.artistImage}
                  alt=""
                  className="h-11 w-11 rounded-full border border-[rgba(214,173,101,0.4)] object-cover"
                />
                <div>
                  <p className="text-[9px] font-bold uppercase tracking-[0.2em] text-muted-2">Performed by</p>
                  <p className="font-display text-[25px] font-medium italic leading-tight text-gold-bright">
                    {concert.artist}
                  </p>
                </div>
              </div>

              <p className="mt-4 max-w-[56ch] font-display text-[23px] font-normal italic leading-[1.3] text-marble">
                {concert.tagline}
              </p>

              <div className="mt-4 space-y-3 text-[14px] leading-[1.72] text-[rgba(245,240,232,0.74)]">
                {concert.description.map((paragraph) => (
                  <p key={paragraph.slice(0, 36)}>{paragraph}</p>
                ))}
              </div>

              <dl className="mt-6 grid grid-cols-2 gap-x-8 gap-y-4 border-y border-line py-5">
                <DetailFact icon={<CalendarDays size={16} aria-hidden="true" />} label="Date & time · your local time">
                  {formatEventDateLong(concert.startsAt)}
                  <span className="mt-0.5 block text-[12px] font-normal text-muted">
                    {formatEventTime(concert.startsAt)} · {localZone.replace(/_/g, ' ')}
                  </span>
                </DetailFact>
                <DetailFact icon={<MapPin size={16} aria-hidden="true" />} label="Venue">
                  {concert.venue.name}
                  <span className="mt-0.5 block text-[12px] font-normal text-muted">
                    {concert.venue.address}
                  </span>
                </DetailFact>
                <DetailFact icon={<Clock3 size={16} aria-hidden="true" />} label="Evening schedule">
                  Doors {formatEventTime(concert.doorsOpen)}
                  <span className="mt-0.5 block text-[12px] font-normal text-muted">
                    {concert.runtimeMinutes} minutes · Venue time ({venueZoneCity}):{' '}
                    {formatInTimeZone(concert.startsAt, concert.venue.timezone, {
                      weekday: undefined,
                      month: undefined,
                      day: undefined,
                      hour: 'numeric',
                      minute: '2-digit',
                    })}
                  </span>
                </DetailFact>
                <DetailFact icon={<Users size={16} aria-hidden="true" />} label="Good to know">
                  {concert.ageRecommendation}
                  <span className="mt-0.5 block text-[12px] font-normal text-muted">
                    {concert.venue.capacity} guests · Performed in the round
                  </span>
                </DetailFact>
              </dl>

              <div className="mt-7 flex flex-wrap items-center gap-4">
                <button type="button" className="btn btn-primary btn-lg group" onClick={scrollToTickets}>
                  <Ticket size={16} aria-hidden="true" />
                  Book Tickets
                  <ArrowRight size={15} className="icon-shift" aria-hidden="true" />
                </button>
                <Link to={`/arena?zone=vip`} className="btn btn-secondary btn-lg">
                  <Orbit size={16} aria-hidden="true" />
                  View the Arena
                </Link>
                {priceRange ? (
                  <p className="ml-1 text-[11.5px] leading-snug text-muted">
                    <span className="block text-[9px] font-bold uppercase tracking-[0.18em] text-muted-2">Tickets from</span>
                    <span className="font-display text-[24px] font-medium text-cream">
                      {formatMoney(priceRange.min, catalog?.currency ?? concert.currency)}
                    </span>{' '}
                    to {formatMoney(priceRange.max, catalog?.currency ?? concert.currency)}
                  </p>
                ) : null}
              </div>
            </motion.div>
          </div>
        </section>

        {/* ============================== TICKET TIERS ============================== */}
        <section id="tickets" className="scroll-mt-[76px] border-t border-line bg-[#0f0e0c] py-20 xl:py-24">
          <div className="container-x">
            <div className="flex flex-wrap items-end justify-between gap-8">
              <div>
                <p className="eyebrow">Tickets · {catalog?.currency ?? concert.currency}</p>
                <h2 className="mt-4 font-display text-[48px] font-medium leading-none text-cream xl:text-[56px]">
                  Choose Your Place
                </h2>
                <p className="mt-4 max-w-[58ch] text-[14px] leading-relaxed text-muted">
                  Three ways to experience {concert.title}. Every ticket includes access to the arena, food and wine
                  villages, and all applicable taxes. Availability updates in real time.
                </p>
              </div>
              <div className="flex items-center gap-2.5 border border-line bg-surface px-4 py-3 text-[10.5px] font-semibold uppercase tracking-[0.14em] text-muted">
                <ShieldCheck size={14} className="text-gold" aria-hidden="true" />
                Official box office · Instant e-ticket
              </div>
            </div>

            {catalogLoading && !catalog ? (
              <div className="mt-12 grid grid-cols-3 gap-6" aria-hidden="true">
                {[0, 1, 2].map((index) => (
                  <div key={index} className="skeleton h-[560px] w-full" />
                ))}
              </div>
            ) : catalogError && !catalog ? (
              <div className="mt-12">
                <ErrorState
                  title="Ticket availability could not be loaded"
                  message={catalogError.message}
                  onRetry={() => void refreshCatalog()}
                />
              </div>
            ) : catalog ? (
              <>
                <div className="mt-12 grid grid-cols-3 items-stretch gap-6">
                  {catalog.tiers.map((tier, index) => (
                    <TicketTierPanel key={tier.id} tier={tier} slug={concert.slug} index={index} />
                  ))}
                </div>
                <p className="mt-10 flex items-center justify-center gap-2 text-center text-[11.5px] text-muted-2">
                  <Info size={13} aria-hidden="true" />
                  Booking is powered by a simulated checkout in this demo. You will choose exact quantities on the next
                  step.
                </p>
              </>
            ) : null}
          </div>
        </section>

        {/* ============================== KNOW BEFORE YOU GO ============================== */}
        <section className="border-t border-line bg-ink py-16">
          <div className="container-x grid grid-cols-3 gap-10">
            <div>
              <p className="eyebrow eyebrow--plain text-[10px]">Before you go</p>
              <h2 className="mt-3 font-display text-[32px] font-medium leading-tight text-cream">
                A seamless night at the Amphitheatrum
              </h2>
            </div>
            <div className="flex items-start gap-3.5">
              <Clock3 size={17} className="mt-1 shrink-0 text-gold" aria-hidden="true" />
              <div>
                <p className="text-[12.5px] font-semibold text-cream">Arrive early</p>
                <p className="mt-1.5 text-[12.5px] leading-relaxed text-muted">
                  Doors open 90 minutes before showtime. Join us on the terrace for a golden-hour aperitivo before the
                  performance begins.
                </p>
              </div>
            </div>
            <div className="flex items-start gap-3.5">
              <ShieldCheck size={17} className="mt-1 shrink-0 text-gold" aria-hidden="true" />
              <div>
                <p className="text-[12.5px] font-semibold text-cream">Flexible, secure booking</p>
                <p className="mt-1.5 text-[12.5px] leading-relaxed text-muted">
                  Your seats are held while you complete checkout. Digital tickets are issued instantly and accepted at
                  every gate.
                </p>
              </div>
            </div>
          </div>
        </section>
      </main>

      <Footer />
    </div>
  );
}
