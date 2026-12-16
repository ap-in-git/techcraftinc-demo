import { motion } from 'framer-motion';
import { ArrowUpRight, CalendarDays, Check, Clock3, Download, Home, MapPin, ShieldCheck, Ticket } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import type { Booking } from '../types/booking';
import type { Concert } from '../types/concert';
import { formatMoney } from '../utils/currency';
import { formatEventDateLong, formatEventTime } from '../utils/date';
import { downloadTicket } from '../utils/downloadTicket';
import { DigitalTicketQR } from './DigitalTicketQR';

interface BookingConfirmationProps {
  booking: Booking;
  concert: Concert;
}

const SPARKS = [
  { x: -74, y: -38, size: 5, delay: 0.05 },
  { x: 68, y: -52, size: 4, delay: 0.12 },
  { x: -92, y: 18, size: 3, delay: 0.18 },
  { x: 88, y: 12, size: 5, delay: 0.08 },
  { x: -52, y: 62, size: 4, delay: 0.22 },
  { x: 58, y: 58, size: 3, delay: 0.16 },
  { x: 24, y: -78, size: 3, delay: 0.2 },
  { x: -28, y: -70, size: 4, delay: 0.1 },
];

const containerVariants = {
  hidden: { opacity: 0 },
  show: {
    opacity: 1,
    transition: { staggerChildren: 0.12, delayChildren: 0.05 },
  },
};

const itemVariants = {
  hidden: { opacity: 0, y: 20 },
  show: { opacity: 1, y: 0, transition: { duration: 0.7, ease: [0.22, 1, 0.36, 1] as const } },
};

const PAYMENT_LABELS: Record<string, string> = {
  card: 'Credit / debit card',
  'apple-pay': 'Apple Pay',
  paypal: 'PayPal',
};

/**
 * Premium confirmation experience: a celebratory seal, the booking reference,
 * a digital ticket with QR placeholder and a downloadable keepsake ticket.
 */
export function BookingConfirmation({ booking, concert }: BookingConfirmationProps) {
  const [downloaded, setDownloaded] = useState(false);
  const timerRef = useRef<number | null>(null);
  const totalTickets = booking.items.reduce((sum, item) => sum + item.qty, 0);
  const currency = booking.currency;
  const tierSummary = booking.items.map((item) => `${item.qty}× ${item.tierName}`).join(' · ');
  const paymentLabel = booking.payment?.method ? PAYMENT_LABELS[booking.payment.method] ?? 'Card' : 'Card';

  useEffect(() => {
    return () => {
      if (timerRef.current) window.clearTimeout(timerRef.current);
    };
  }, []);

  const handleDownload = () => {
    downloadTicket(booking, concert);
    setDownloaded(true);
    if (timerRef.current) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => setDownloaded(false), 3200);
  };

  return (
    <motion.div
      variants={containerVariants}
      initial="hidden"
      animate="show"
      className="relative overflow-hidden bg-ink pb-24 pt-16 xl:pt-20"
    >
      {/* Atmospheric golden wash */}
      <div
        className="pointer-events-none absolute inset-x-0 top-0 h-[560px] bg-[radial-gradient(ellipse_55%_65%_at_50%_0%,rgba(214,173,101,0.16),transparent_70%)]"
        aria-hidden="true"
      />
      <div
        className="pointer-events-none absolute left-1/2 top-[-120px] h-[420px] w-[820px] -translate-x-1/2 rounded-[50%] border border-[rgba(214,173,101,0.12)]"
        aria-hidden="true"
      />
      <div
        className="pointer-events-none absolute left-1/2 top-[-170px] h-[520px] w-[1020px] -translate-x-1/2 rounded-[50%] border border-[rgba(214,173,101,0.07)]"
        aria-hidden="true"
      />

      <div className="container-x relative">
        {/* Hero */}
        <div className="mx-auto flex max-w-[920px] flex-col items-center text-center">
          <motion.div variants={itemVariants} className="relative">
            {SPARKS.map((spark, index) => (
              <motion.span
                key={index}
                className="absolute left-1/2 top-1/2 block rounded-full bg-gold"
                style={{ width: spark.size, height: spark.size, marginLeft: -spark.size / 2, marginTop: -spark.size / 2 }}
                initial={{ opacity: 0, x: 0, y: 0, scale: 0.4 }}
                animate={{ opacity: [0, 1, 0], x: spark.x, y: spark.y, scale: [0.4, 1, 0.4] }}
                transition={{ duration: 1.5, delay: 0.5 + spark.delay, ease: 'easeOut' }}
                aria-hidden="true"
              />
            ))}
            <motion.div
              initial={{ scale: 0.6, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              transition={{ type: 'spring', stiffness: 210, damping: 16, delay: 0.15 }}
              className="relative flex h-[84px] w-[84px] items-center justify-center rounded-full border border-[rgba(214,173,101,0.55)] bg-[rgba(214,173,101,0.07)] shadow-[0_0_60px_-10px_rgba(214,173,101,0.45)]"
            >
              <span className="absolute inset-[7px] rounded-full border border-dashed border-[rgba(214,173,101,0.4)]" aria-hidden="true" />
              <Check size={32} strokeWidth={1.7} className="relative text-gold-bright" aria-hidden="true" />
            </motion.div>
          </motion.div>

          <motion.p variants={itemVariants} className="eyebrow mt-7">
            Booking confirmed · {booking.reference}
          </motion.p>

          <motion.h1
            variants={itemVariants}
            className="mt-5 font-display text-[58px] font-medium uppercase leading-[0.92] tracking-[-0.02em] text-cream xl:text-[78px]"
          >
            Your night.
            <br />
            Your arena.
            <br />
            <span className="italic normal-case text-gold-bright">Your legend.</span>
          </motion.h1>

          <motion.p variants={itemVariants} className="mt-8 max-w-[56ch] text-[15px] leading-[1.75] text-[rgba(245,240,232,0.72)]">
            Your place under the arches is secured. A confirmation has been sent to{' '}
            <span className="text-cream">{booking.customer?.email ?? 'your email'}</span>. Present your digital ticket at
            the golden gate — we will take care of the rest.
          </motion.p>
        </div>

        {/* Digital ticket */}
        <motion.div
          variants={itemVariants}
          className="relative mx-auto mt-14 max-w-[1120px]"
          data-testid="confirmation-ticket"
        >
          <div className="ticket-notch grid grid-cols-[minmax(0,1fr)_326px] border border-[rgba(214,173,101,0.34)] bg-surface shadow-[0_40px_100px_-40px_rgba(0,0,0,0.9)]">
            {/* Main ticket body */}
            <div className="min-w-0 px-9 py-8 xl:px-10">
              <div className="flex items-start justify-between gap-6">
                <div className="flex min-w-0 items-center gap-5">
                  <div className="h-[86px] w-[86px] shrink-0 overflow-hidden border border-line bg-[#0e0c0a]">
                    <img src={concert.image} alt="" className="h-full w-full object-cover" />
                  </div>
                  <div className="min-w-0">
                    <p className="eyebrow eyebrow--plain text-[9.5px]">
                      {concert.category} · {concert.venue.city}
                    </p>
                    <h2 className="mt-1.5 truncate font-display text-[38px] font-medium leading-none text-cream">
                      {concert.title}
                    </h2>
                    <p className="mt-1.5 text-[11px] font-semibold uppercase tracking-[0.18em] text-gold">
                      {concert.artist}
                    </p>
                  </div>
                </div>
                <span className="mt-1 hidden shrink-0 items-center gap-2 border border-[rgba(159,176,154,0.32)] bg-[rgba(159,176,154,0.1)] px-3 py-1.5 text-[9px] font-extrabold uppercase tracking-[0.16em] text-[#b9c9b3] xl:inline-flex">
                  <span className="h-1.5 w-1.5 rounded-full bg-current" aria-hidden="true" />
                  Paid in full
                </span>
              </div>

              <div className="mt-7 grid grid-cols-3 gap-6 border-y border-line py-5">
                <div className="flex items-start gap-3">
                  <CalendarDays size={16} className="mt-0.5 shrink-0 text-gold" aria-hidden="true" />
                  <div>
                    <p className="text-[9px] font-bold uppercase tracking-[0.2em] text-muted-2">Date</p>
                    <p className="mt-1 text-[13.5px] font-medium text-cream">{formatEventDateLong(concert.startsAt)}</p>
                    <p className="mt-0.5 text-[11px] text-muted">Local to your timezone</p>
                  </div>
                </div>
                <div className="flex items-start gap-3">
                  <Clock3 size={16} className="mt-0.5 shrink-0 text-gold" aria-hidden="true" />
                  <div>
                    <p className="text-[9px] font-bold uppercase tracking-[0.2em] text-muted-2">Showtime</p>
                    <p className="mt-1 text-[13.5px] font-medium text-cream">{formatEventTime(concert.startsAt)}</p>
                    <p className="mt-0.5 text-[11px] text-muted">Doors {formatEventTime(concert.doorsOpen)}</p>
                  </div>
                </div>
                <div className="flex items-start gap-3">
                  <MapPin size={16} className="mt-0.5 shrink-0 text-gold" aria-hidden="true" />
                  <div>
                    <p className="text-[9px] font-bold uppercase tracking-[0.2em] text-muted-2">Venue</p>
                    <p className="mt-1 text-[13.5px] font-medium text-cream">{concert.venue.name}</p>
                    <p className="mt-0.5 text-[11px] text-muted">
                      {concert.venue.city}, {concert.venue.country}
                    </p>
                  </div>
                </div>
              </div>

              <div className="mt-6">
                <div className="flex items-center justify-between text-[9px] font-bold uppercase tracking-[0.2em] text-muted-2">
                  <span>Your tickets</span>
                  <span>Line total</span>
                </div>
                <ul className="mt-2.5 divide-y divide-[rgba(245,240,232,0.07)]">
                  {booking.items.map((item) => (
                    <li key={item.tierId} className="flex items-center justify-between gap-4 py-2.5">
                      <div className="flex items-center gap-3">
                        <span className="flex h-7 w-7 items-center justify-center border border-line-strong bg-[#15130f] text-gold">
                          <Ticket size={13} strokeWidth={1.7} aria-hidden="true" />
                        </span>
                        <div>
                          <p className="text-[13px] font-semibold text-cream">{item.tierName}</p>
                          <p className="text-[11px] tabular-nums text-muted">
                            {item.qty} × {formatMoney(item.unitPriceCents, currency)}
                          </p>
                        </div>
                      </div>
                      <span className="font-mono text-[13px] font-medium tabular-nums text-cream">
                        {formatMoney(item.lineTotalCents, currency)}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>

              <div className="mt-5 flex items-end justify-between gap-6 border-t border-[rgba(214,173,101,0.26)] pt-5">
                <div>
                  <p className="text-[9px] font-bold uppercase tracking-[0.22em] text-gold">Total paid</p>
                  <p className="mt-1 text-[11.5px] text-muted">
                    {paymentLabel}
                    {booking.payment?.providerRef ? ` · Ref ${booking.payment.providerRef}` : ''}
                  </p>
                </div>
                <div className="text-right">
                  <span className="font-display text-[44px] font-medium leading-none tabular-nums text-cream">
                    {formatMoney(booking.pricing.totalCents, currency)}
                  </span>
                  <span className="ml-2 text-[9.5px] font-bold uppercase tracking-[0.16em] text-muted-2">{currency}</span>
                </div>
              </div>
            </div>

            {/* QR stub */}
            <div className="relative flex flex-col items-center border-l border-dashed border-[rgba(214,173,101,0.3)] bg-[#181511] px-7 py-8 text-center">
              <p className="eyebrow eyebrow--plain text-[9.5px]">Your digital ticket</p>
              <p className="mt-2 font-mark text-[20px] font-semibold tracking-[0.14em] text-cream" data-testid="booking-reference">
                {booking.reference}
              </p>

              <div className="mt-6 w-[196px] border border-[rgba(214,173,101,0.3)] bg-[#f5efe2] p-2.5 shadow-[0_18px_40px_-20px_rgba(0,0,0,0.8)]">
                <DigitalTicketQR seed={`${booking.id}:${booking.reference}`} />
              </div>
              <p className="mt-3 text-[8.5px] font-bold uppercase tracking-[0.22em] text-muted-2">
                Scan at the golden gate
              </p>

              <div className="mt-7 w-full border-t border-dashed border-line-strong pt-5">
                <p className="text-[9px] font-bold uppercase tracking-[0.2em] text-muted-2">Admission</p>
                <p className="mt-1 font-display text-[46px] font-medium leading-none text-gold-bright">
                  {String(totalTickets).padStart(2, '0')}
                </p>
                <p className="mt-1 text-[9.5px] font-bold uppercase tracking-[0.2em] text-muted">
                  {totalTickets === 1 ? 'Guest' : 'Guests'}
                </p>
                <p className="mt-4 text-[11px] leading-relaxed text-[rgba(245,240,232,0.7)]">{tierSummary}</p>
              </div>

              <div className="mt-6 flex items-center gap-2 text-[10px] text-muted-2">
                <ShieldCheck size={13} className="text-gold/80" aria-hidden="true" />
                {booking.customer?.fullName ?? 'Ticket holder'}
              </div>
            </div>
          </div>

          <p className="mt-4 text-center text-[10.5px] uppercase tracking-[0.14em] text-muted-2">
            QR graphic is a placeholder · Booking ID {booking.id}
          </p>
        </motion.div>

        {/* Actions */}
        <motion.div variants={itemVariants} className="mt-10 flex flex-col items-center">
          <div className="flex flex-wrap items-center justify-center gap-4">
            <button type="button" className="btn btn-primary btn-lg min-w-[230px]" onClick={handleDownload} data-testid="download-ticket">
              {downloaded ? <Check size={16} aria-hidden="true" /> : <Download size={16} aria-hidden="true" />}
              {downloaded ? 'Ticket downloaded' : 'Download Ticket'}
            </button>
            <Link to="/" className="btn btn-secondary btn-lg">
              <Home size={15} aria-hidden="true" />
              Return to Homepage
            </Link>
          </div>
          <Link
            to={`/concerts/${concert.slug}`}
            className="mt-5 inline-flex items-center gap-1.5 text-[10.5px] font-bold uppercase tracking-[0.18em] text-muted transition-colors hover:text-gold"
          >
            View concert details
            <ArrowUpRight size={12} aria-hidden="true" />
          </Link>
          <p className="mt-6 max-w-[62ch] text-center text-[11px] leading-relaxed text-muted-2">
            This is a frontend demonstration booking. No real payment was processed and the ticket above is not valid
            for admission. Keep your booking reference for your records.
          </p>
        </motion.div>
      </div>
    </motion.div>
  );
}
