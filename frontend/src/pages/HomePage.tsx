import { AnimatePresence, motion } from 'framer-motion';
import {
  ArrowDown,
  ArrowRight,
  ArrowUpRight,
  CalendarDays,
  Landmark,
  MapPin,
  MousePointer2,
  Orbit,
  Ticket,
  Users,
} from 'lucide-react';
import { Suspense, lazy, useEffect, useMemo, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { ConcertCard } from '../components/ConcertCard';
import { FeaturedConcert } from '../components/FeaturedConcert';
import { Footer } from '../components/layout/Footer';
import { Navbar } from '../components/layout/Navbar';
import { ErrorState } from '../components/ui/ErrorState';
import { LoadingScreen } from '../components/ui/LoadingScreen';
import { useConcertCatalogs } from '../hooks/useConcertCatalogs';
import { useConcerts } from '../hooks/useConcerts';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { usePrefersReducedMotion } from '../hooks/usePrefersReducedMotion';
import { useTicketSelection } from '../features/tickets/TicketSelectionContext';
import { useWebGLSupport } from '../hooks/useWebGLSupport';
import type { TicketTierId } from '../types/concert';
import { cn } from '../utils/cn';
import { formatEventDate, formatEventTime } from '../utils/date';
import { TIER_COLORS } from '../three/materials/palette';

const ColosseumScene = lazy(() => import('../three/scenes/ColosseumScene'));

const ZONE_LEGEND: { id: TicketTierId; label: string }[] = [
  { id: 'vip', label: 'VIP' },
  { id: 'front-row', label: 'Front Row' },
  { id: 'ga', label: 'General Admission' },
];

function SectionSkeleton() {
  return (
    <div className="space-y-8" aria-hidden="true">
      <div className="skeleton h-[420px] w-full" />
      <div className="grid grid-cols-3 gap-6">
        <div className="skeleton h-[380px]" />
        <div className="skeleton h-[380px]" />
        <div className="skeleton h-[380px]" />
      </div>
    </div>
  );
}

export default function HomePage() {
  useDocumentTitle();
  const location = useLocation();
  const navigate = useNavigate();
  const reducedMotion = usePrefersReducedMotion();
  const webglSupported = useWebGLSupport();
  const { focusTier } = useTicketSelection();
  const [hoveredTier, setHoveredTier] = useState<TicketTierId | null>(null);
  const [category, setCategory] = useState<string>('All');

  const { data: concerts, loading, error, retry } = useConcerts();
  const concertIds = useMemo(() => concerts?.map((concert) => concert.id) ?? [], [concerts]);
  const { catalogs } = useConcertCatalogs(concertIds);

  const featured = useMemo(
    () => concerts?.find((concert) => concert.featured) ?? concerts?.[0] ?? null,
    [concerts],
  );

  const categories = useMemo(
    () => ['All', ...Array.from(new Set((concerts ?? []).map((concert) => concert.category)))],
    [concerts],
  );

  const visibleConcerts = useMemo(
    () => (concerts ?? []).filter((concert) => category === 'All' || concert.category === category),
    [concerts, category],
  );

  const artists = useMemo(() => {
    const seen = new Set<string>();
    return (concerts ?? []).filter((concert) => {
      if (seen.has(concert.artist)) return false;
      seen.add(concert.artist);
      return true;
    });
  }, [concerts]);

  const tickerItems = useMemo(() => {
    if (!concerts || concerts.length === 0) {
      return [
        { key: 'a', label: 'The 2027 Season', meta: 'On sale now' },
        { key: 'b', label: 'Six nights under the Roman sky', meta: 'May — September' },
      ];
    }
    return concerts.map((concert) => ({
      key: concert.id,
      label: concert.artist,
      meta: formatEventDate(concert.startsAt),
    }));
  }, [concerts]);

  useEffect(() => {
    if (!location.hash) return undefined;
    const targetId = location.hash.replace('#', '');
    const timer = window.setTimeout(() => {
      document.getElementById(targetId)?.scrollIntoView({
        behavior: reducedMotion ? 'auto' : 'smooth',
        block: 'start',
      });
    }, 120);
    return () => window.clearTimeout(timer);
  }, [location.hash, reducedMotion]);

  const scrollToConcerts = () => {
    document.getElementById('concerts')?.scrollIntoView({
      behavior: reducedMotion ? 'auto' : 'smooth',
      block: 'start',
    });
  };

  const handleZoneSelect = (tierId: TicketTierId) => {
    focusTier(tierId);
    navigate(`/arena?zone=${tierId}`);
  };

  return (
    <div className="bg-ink">
      <Navbar variant="overlay" />

      {/* ============================== HERO ============================== */}
      <section
        className="scene-shell relative h-[100svh] min-h-[760px] max-h-[1120px] w-full overflow-hidden"
        aria-label="Colosseum Live — Where legends come alive"
      >
        <div className={cn('absolute inset-0', !webglSupported && 'z-[6]')}>
          <Suspense fallback={<LoadingScreen variant="scene" message="Raising the amphitheatre" />}>
            <ColosseumScene
              mode="hero"
              hoveredTier={hoveredTier}
              focusTier={null}
              selectedTier={null}
              showLabels={false}
              onHoverTier={setHoveredTier}
              onSelectTier={handleZoneSelect}
            />
          </Suspense>
        </div>

        {/* Cinematic text scrims */}
        <div
          className="pointer-events-none absolute inset-0 z-[5] bg-[linear-gradient(90deg,rgba(9,8,7,0.94)_0%,rgba(9,8,7,0.82)_28%,rgba(9,8,7,0.42)_52%,rgba(9,8,7,0.08)_72%,rgba(9,8,7,0.22)_100%)]"
          aria-hidden="true"
        />
        <div
          className="pointer-events-none absolute inset-x-0 bottom-0 z-[5] h-[30%] bg-[linear-gradient(180deg,transparent,rgba(11,10,8,0.88))]"
          aria-hidden="true"
        />
        <div className="scene-vignette z-[4]" aria-hidden="true" />

        <div className="container-x relative z-10 flex h-full flex-col justify-center pb-[116px] pt-[100px]">
          <div className="max-w-[860px]">
            <motion.p
              initial={{ opacity: 0, y: 16 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.8, delay: 0.2, ease: [0.22, 1, 0.36, 1] }}
              className="eyebrow"
            >
              The 2027 Season · The Amphitheatrum · Rome
            </motion.p>

            <motion.h1
              initial={{ opacity: 0, y: 30 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 1, delay: 0.35, ease: [0.22, 1, 0.36, 1] }}
              className="mt-7 font-display text-[clamp(58px,6.8vw,106px)] font-medium uppercase leading-[0.86] tracking-[-0.02em] text-cream"
            >
              Where legends
              <br />
              Come <em className="font-normal italic text-gold-bright">alive</em>
            </motion.h1>

            <motion.p
              initial={{ opacity: 0, y: 22 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.9, delay: 0.55, ease: [0.22, 1, 0.36, 1] }}
              className="mt-8 max-w-[440px] text-[17px] leading-[1.7] text-[rgba(245,240,232,0.8)]"
            >
              Experience unforgettable performances in an extraordinary arena.
            </motion.p>

            <motion.div
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.9, delay: 0.7, ease: [0.22, 1, 0.36, 1] }}
              className="mt-10 flex flex-wrap items-center gap-4"
            >
              <button type="button" className="btn btn-primary btn-lg group" onClick={scrollToConcerts}>
                <Ticket size={16} aria-hidden="true" />
                Explore Concerts
                <ArrowDown size={15} className="transition-transform duration-300 group-hover:translate-y-0.5" aria-hidden="true" />
              </button>
              <Link to="/arena" className="btn btn-secondary btn-lg">
                <Orbit size={16} aria-hidden="true" />
                Explore the Arena
              </Link>
            </motion.div>

            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={{ duration: 1, delay: 1 }}
              className="mt-10 flex items-center gap-5 text-[10.5px] font-semibold uppercase tracking-[0.18em] text-[rgba(245,240,232,0.58)]"
            >
              <span className="flex items-center gap-2">
                <CalendarDays size={13} className="text-gold" aria-hidden="true" />
                May — September 2027
              </span>
              <span className="h-3 w-px bg-[rgba(245,240,232,0.2)]" aria-hidden="true" />
              <span className="flex items-center gap-2">
                <Users size={13} className="text-gold" aria-hidden="true" />
                650 guests per night
              </span>
            </motion.div>
          </div>
        </div>

        {/* Scene controls hints + zone legend */}
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ duration: 0.8, delay: 1.3 }}
          className="absolute inset-x-0 bottom-8 z-10 hidden items-end justify-between px-[var(--gutter)] xl:flex"
        >
          <span className="flex items-center gap-2.5 text-[10px] font-semibold uppercase tracking-[0.18em] text-[rgba(245,240,232,0.55)]">
            <MousePointer2 size={13} className="text-gold" aria-hidden="true" />
            Drag to orbit · Select a zone to explore
          </span>
          <div className="flex items-center gap-6">
            <span className="text-[9.5px] font-bold uppercase tracking-[0.2em] text-muted-2">Seating zones</span>
            {ZONE_LEGEND.map((zone) => (
              <span
                key={zone.id}
                className={`flex items-center gap-2 text-[10px] font-bold uppercase tracking-[0.16em] transition-colors duration-300 ${
                  hoveredTier === zone.id ? 'text-cream' : 'text-[rgba(245,240,232,0.64)]'
                }`}
              >
                <span
                  className="h-2 w-2 rounded-full"
                  style={{ backgroundColor: TIER_COLORS[zone.id], boxShadow: hoveredTier === zone.id ? `0 0 10px ${TIER_COLORS[zone.id]}` : undefined }}
                  aria-hidden="true"
                />
                {zone.label}
              </span>
            ))}
          </div>
        </motion.div>
      </section>

      {/* ============================== TICKER ============================== */}
      <div className="overflow-hidden border-y border-line bg-[#0f0e0c] py-[18px]" aria-label="2027 season artists and dates">
        <div className="flex w-max animate-marquee hover:[animation-play-state:paused]">
          {[0, 1].map((groupIndex) => (
            <div key={groupIndex} className="flex shrink-0 items-center" aria-hidden={groupIndex === 1}>
              {tickerItems.map((item) => (
                <span key={`${groupIndex}-${item.key}`} className="flex shrink-0 items-center">
                  <span className="px-8 font-display text-[23px] font-medium italic leading-none text-cream">
                    {item.label}
                  </span>
                  <span className="text-[10px] font-bold uppercase tracking-[0.2em] text-gold">{item.meta}</span>
                  <span className="mx-8 h-1 w-1 rotate-45 bg-gold/70" aria-hidden="true" />
                </span>
              ))}
            </div>
          ))}
        </div>
      </div>

      {/* ============================== FEATURED CONCERTS ============================== */}
      <section id="concerts" className="scroll-mt-[76px] bg-ink py-24 xl:py-28">
        <div className="container-x">
          <div className="flex items-end justify-between gap-10">
            <div>
              <p className="eyebrow">The 2027 Season</p>
              <h2 className="mt-4 font-display text-[52px] font-medium leading-none text-cream xl:text-[62px]">
                Featured Concerts
              </h2>
            </div>
            <p className="hidden max-w-[38ch] pb-1 text-[13.5px] leading-relaxed text-muted lg:block">
              Six singular nights beneath the arches of Rome — from celestial pop and symphonic rock to a candlelit
              orchestral finale.
            </p>
          </div>

          <div className="mt-14">
            {loading ? (
              <SectionSkeleton />
            ) : error ? (
              <ErrorState
                title="The season could not be loaded"
                message={error.message}
                code={error.code}
                onRetry={retry}
              />
            ) : featured ? (
              <FeaturedConcert concert={featured} catalog={catalogs[featured.id]} />
            ) : (
              <ErrorState
                title="No concerts announced yet"
                message="New performances are being added to the 2027 season. Please check back soon."
              />
            )}
          </div>
        </div>
      </section>

      {/* ============================== UPCOMING PERFORMANCES ============================== */}
      <section className="border-t border-line bg-[#0f0e0c] pb-24 pt-20 xl:pb-28">
        <div className="container-x">
          <div className="flex flex-wrap items-end justify-between gap-8">
            <div>
              <p className="eyebrow">Concert Categories</p>
              <h2 className="mt-4 font-display text-[46px] font-medium leading-none text-cream xl:text-[54px]">
                Upcoming Performances
              </h2>
            </div>
            <div className="flex max-w-full flex-wrap items-center gap-2.5" role="group" aria-label="Filter concerts by category">
              {categories.map((entry) => (
                <button
                  key={entry}
                  type="button"
                  className="chip"
                  aria-pressed={category === entry}
                  onClick={() => setCategory(entry)}
                >
                  {entry}
                </button>
              ))}
            </div>
          </div>

          <div className="mt-10 flex items-center justify-between border-b border-line pb-5">
            <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-muted">
              {loading ? 'Loading the season…' : `${visibleConcerts.length} ${visibleConcerts.length === 1 ? 'performance' : 'performances'} on sale`}
            </p>
            <p className="text-[11px] text-muted-2">
              Prices in USD · Dates shown in your local timezone
            </p>
          </div>

          {loading ? (
            <div className="mt-8 grid grid-cols-3 gap-6" aria-hidden="true">
              {[0, 1, 2].map((index) => (
                <div key={index} className="skeleton aspect-[4/5] w-full" />
              ))}
            </div>
          ) : (
            <motion.div layout className="mt-8 grid grid-cols-3 gap-6">
              <AnimatePresence mode="popLayout" initial={false}>
                {visibleConcerts.map((concert, index) => (
                  <ConcertCard
                    key={concert.id}
                    concert={concert}
                    catalog={catalogs[concert.id]}
                    index={index}
                    animateIn={false}
                  />
                ))}
              </AnimatePresence>
            </motion.div>
          )}

          {error && !loading ? (
            <div className="mt-8">
              <ErrorState variant="inline" title="Concerts unavailable" message={error.message} onRetry={retry} />
            </div>
          ) : null}
        </div>
      </section>

      {/* ============================== POPULAR ARTISTS ============================== */}
      <section id="artists" className="scroll-mt-[76px] bg-ink py-24 xl:py-28">
        <div className="container-x">
          <div className="flex items-end justify-between gap-10">
            <div>
              <p className="eyebrow">Voices of the Season</p>
              <h2 className="mt-4 font-display text-[52px] font-medium leading-none text-cream xl:text-[62px]">
                Popular Artists
              </h2>
            </div>
            <p className="hidden max-w-[36ch] pb-1 text-[13.5px] leading-relaxed text-muted lg:block">
              Icons of tomorrow and legends of the stage — meet the artists lighting up the 2027 season.
            </p>
          </div>

          {loading ? (
            <div className="mt-14 grid grid-cols-6 gap-5" aria-hidden="true">
              {Array.from({ length: 6 }, (_, index) => (
                <div key={index} className="skeleton aspect-[3/4.4] w-full" />
              ))}
            </div>
          ) : (
            <div className="mt-14 grid grid-cols-6 gap-5">
              {artists.map((artistConcert, index) => (
                <motion.div
                  key={artistConcert.id}
                  initial={{ opacity: 0, y: 24 }}
                  whileInView={{ opacity: 1, y: 0 }}
                  viewport={{ once: true, margin: '-60px' }}
                  transition={{ duration: 0.65, delay: index * 0.06, ease: [0.22, 1, 0.36, 1] }}
                >
                  <Link
                    to={`/concerts/${artistConcert.slug}`}
                    className="group block focus-visible:outline-none"
                    aria-label={`${artistConcert.artist} — ${artistConcert.title}. View concert details.`}
                  >
                    <div className="arch-frame--round relative aspect-[3/4] overflow-hidden border border-line bg-[#0d0c0a] transition-colors duration-500 group-hover:border-[rgba(214,173,101,0.5)] group-focus-visible:border-gold">
                      <img
                        src={artistConcert.artistImage}
                        alt={`${artistConcert.artist} performing live`}
                        loading="lazy"
                        decoding="async"
                        className="h-full w-full object-cover brightness-[0.8] saturate-[0.82] transition-[transform,filter] duration-[1100ms] ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:scale-[1.06] group-hover:brightness-[0.94]"
                      />
                      <div className="absolute inset-0 bg-gradient-to-t from-[rgba(11,10,8,0.88)] via-transparent to-transparent" />
                      <span className="absolute right-4 top-5 font-mark text-[9px] uppercase tracking-[0.2em] text-gold/90">
                        0{index + 1}
                      </span>
                      <div className="absolute inset-x-0 bottom-0 p-4">
                        <span className="text-[8.5px] font-bold uppercase tracking-[0.2em] text-gold">
                          {artistConcert.category}
                        </span>
                      </div>
                    </div>
                    <div className="mt-4 flex items-start justify-between gap-2">
                      <div>
                        <h3 className="font-display text-[26px] font-medium leading-[1.02] text-cream transition-colors duration-300 group-hover:text-gold-bright">
                          {artistConcert.artist}
                        </h3>
                        <p className="mt-1.5 text-[11.5px] text-muted">
                          {formatEventDate(artistConcert.startsAt)} · {formatEventTime(artistConcert.startsAt)}
                        </p>
                      </div>
                      <ArrowUpRight
                        size={16}
                        className="mt-1.5 shrink-0 text-muted-2 transition-[transform,color] duration-300 group-hover:-translate-y-0.5 group-hover:translate-x-0.5 group-hover:text-gold"
                        aria-hidden="true"
                      />
                    </div>
                  </Link>
                </motion.div>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* ============================== VENUE ============================== */}
      <section id="venue" className="scroll-mt-[76px] relative overflow-hidden border-t border-line bg-[#0e0d0b] py-24 xl:py-28">
        <div
          className="pointer-events-none absolute -left-40 top-1/2 h-[620px] w-[620px] -translate-y-1/2 rounded-full bg-[radial-gradient(circle,rgba(214,173,101,0.09),transparent_65%)]"
          aria-hidden="true"
        />
        <div className="container-x relative">
          <div className="grid grid-cols-[minmax(0,0.94fr)_minmax(0,1.06fr)] items-center gap-16 xl:gap-24">
            <motion.div
              initial={{ opacity: 0, y: 24 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true, margin: '-80px' }}
              transition={{ duration: 0.8, ease: [0.22, 1, 0.36, 1] }}
            >
              <p className="eyebrow">Featured Venue</p>
              <h2 className="mt-5 font-display text-[58px] font-medium leading-[0.95] text-cream xl:text-[70px]">
                Two thousand years
                <br />
                <span className="italic text-gold-bright">in the making.</span>
              </h2>
              <p className="mt-7 max-w-[52ch] text-[15.5px] leading-[1.8] text-[rgba(245,240,232,0.74)]">
                The Amphitheatrum is Rome’s great stage, reimagined for the sound of now. Ancient travertine arches
                frame a 360° performance space, while three intimate tiers bring you close to every note.
              </p>
              <p className="mt-4 max-w-[52ch] text-[13.5px] leading-relaxed text-muted">
                One evening. Six hundred and fifty guests. A sky full of light. This is where legends come alive.
              </p>

              <dl className="mt-10 grid grid-cols-3 gap-6 border-y border-line py-6">
                <div>
                  <dt className="flex items-center gap-2 text-[9.5px] font-bold uppercase tracking-[0.18em] text-muted-2">
                    <Landmark size={13} className="text-gold" aria-hidden="true" />
                    Capacity
                  </dt>
                  <dd className="mt-2 font-display text-[34px] font-medium leading-none text-cream">650</dd>
                  <dd className="mt-1 text-[11.5px] text-muted">guests per evening</dd>
                </div>
                <div>
                  <dt className="flex items-center gap-2 text-[9.5px] font-bold uppercase tracking-[0.18em] text-muted-2">
                    <Orbit size={13} className="text-gold" aria-hidden="true" />
                    Stage
                  </dt>
                  <dd className="mt-2 font-display text-[34px] font-medium leading-none text-cream">360°</dd>
                  <dd className="mt-1 text-[11.5px] text-muted">performed in the round</dd>
                </div>
                <div>
                  <dt className="flex items-center gap-2 text-[9.5px] font-bold uppercase tracking-[0.18em] text-muted-2">
                    <Ticket size={13} className="text-gold" aria-hidden="true" />
                    Tiers
                  </dt>
                  <dd className="mt-2 font-display text-[34px] font-medium leading-none text-cream">III</dd>
                  <dd className="mt-1 text-[11.5px] text-muted">ways to experience it</dd>
                </div>
              </dl>

              <div className="mt-8 flex flex-wrap items-center gap-x-8 gap-y-4">
                <Link to="/arena" className="btn btn-primary group">
                  <Orbit size={16} aria-hidden="true" />
                  Explore in 3D
                  <ArrowRight size={15} className="icon-shift" aria-hidden="true" />
                </Link>
                <p className="flex items-start gap-2.5 text-[12px] leading-relaxed text-muted">
                  <MapPin size={15} className="mt-0.5 shrink-0 text-gold" aria-hidden="true" />
                  <span>
                    {featured?.venue.name ?? 'The Amphitheatrum'}
                    <br />
                    {featured?.venue.address ?? 'Rome, Italy'}
                  </span>
                </p>
              </div>
            </motion.div>

            <motion.div
              initial={{ opacity: 0, y: 30 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true, margin: '-80px' }}
              transition={{ duration: 0.9, delay: 0.1, ease: [0.22, 1, 0.36, 1] }}
              className="relative mx-auto w-full max-w-[640px] pb-10 pl-10"
            >
              <div className="arch-frame relative aspect-[4/5] w-full overflow-hidden border border-[rgba(214,173,101,0.25)] bg-[#0c0b09]">
                <img
                  src="/images/venue-colosseum.jpg"
                  alt="The Colosseum in Rome, the architectural inspiration for the amphitheatre"
                  loading="lazy"
                  decoding="async"
                  className="h-full w-full scale-[1.02] object-cover brightness-[0.6] contrast-[1.08] saturate-[0.8] sepia-[0.42]"
                />
                <div className="absolute inset-0 bg-[linear-gradient(180deg,rgba(17,14,10,0.08)_0%,rgba(17,14,10,0.18)_42%,rgba(12,10,8,0.94)_100%)]" />
                <div className="absolute bottom-0 left-0 w-[64%] p-7 xl:p-9">
                  <p className="eyebrow eyebrow--plain text-[9.5px]">Roma · Anno LXXX AD</p>
                  <p className="mt-2.5 font-display text-[34px] font-medium italic leading-[0.95] text-cream xl:text-[40px]">
                    The Amphitheatrum
                  </p>
                  <p className="mt-2.5 text-[11.5px] leading-relaxed text-[rgba(245,240,232,0.66)]">
                    Piazza del Colosseo, 1
                    <br />
                    Roma RM · Italia
                  </p>
                </div>
              </div>

              <div className="absolute bottom-3 right-0 w-[37%] border-[5px] border-[#0e0d0b] bg-[#0e0d0b] shadow-[0_24px_60px_-20px_rgba(0,0,0,0.9)]">
                <img
                  src="/images/venue-arches.jpg"
                  alt="Travertine arches of the Roman Colosseum"
                  loading="lazy"
                  decoding="async"
                  className="aspect-[4/3] w-full object-cover brightness-[0.66] contrast-[1.06] saturate-[0.78] sepia-[0.32]"
                />
              </div>
              <div className="absolute right-6 top-8 hidden border border-[rgba(214,173,101,0.4)] bg-[rgba(11,10,8,0.74)] px-4 py-3 text-center backdrop-blur-[3px] xl:block">
                <span className="block font-mark text-[8.5px] uppercase tracking-[0.24em] text-gold">Est. MMXXVII</span>
                <span className="mt-1 block font-display text-[19px] italic leading-none text-cream">A new legend</span>
              </div>
            </motion.div>
          </div>
        </div>
      </section>

      <Footer />
    </div>
  );
}
