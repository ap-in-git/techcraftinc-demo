import { Check } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { BookingSummary, type SummaryItem } from '../components/BookingSummary';
import { CheckoutForm } from '../components/CheckoutForm';
import { Navbar } from '../components/layout/Navbar';
import { ConfirmDialog } from '../components/ui/ConfirmDialog';
import { ErrorState } from '../components/ui/ErrorState';
import { LoadingScreen } from '../components/ui/LoadingScreen';
import { useTicketSelection } from '../features/tickets/TicketSelectionContext';
import { useConcert } from '../hooks/useConcerts';
import { useCurrentUser } from '../hooks/useCurrentUser';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { ApiError, toApiError, type ApiError as ApiErrorType } from '../services/api/errors';
import { bookingService } from '../services/bookingService';
import { getCurrentUser } from '../services/userService';
import type { Booking, CustomerDetails } from '../types/booking';
import type { CheckoutSubmission } from '../types/checkout';
import type { TicketTierId } from '../types/concert';
import { findCountry, getDialCode } from '../utils/countries';
import { createIdempotencyKey } from '../utils/id';
import { normalizePhone } from '../utils/validation';

const ORDER_TIERS: TicketTierId[] = ['vip', 'front-row', 'ga'];

function quantitiesFromBooking(booking: Booking): Record<TicketTierId, number> {
  const result: Record<TicketTierId, number> = { vip: 0, 'front-row': 0, ga: 0 };
  for (const item of booking.items) {
    result[item.tierId] = item.qty;
  }
  return result;
}

function expiredMessageFor(status: Booking['status']): string {
  switch (status) {
    case 'PAYMENT_FAILED':
      return 'The previous payment attempt was declined and the hold was released. Your details and selection are preserved — choose “Reserve again & pay” to try again.';
    case 'CANCELLED':
      return 'This reservation was cancelled and the tickets were released. Your selection is preserved — choose “Reserve again & pay” to secure them again.';
    case 'EXPIRED':
    default:
      return 'Your reservation expired and the held tickets were released. Your details and selection are preserved — choose “Reserve again & pay” to secure them again.';
  }
}

export default function CheckoutPage() {
  useDocumentTitle('Secure checkout');
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const holdParam = searchParams.get('hold');

  const {
    activeHoldId,
    setActiveHoldId,
    resetSelection,
    hydrateSelection,
  } = useTicketSelection();

  const resolvedHoldId = holdParam ?? activeHoldId;

  const [hold, setHold] = useState<Booking | null>(null);
  const [holdLoading, setHoldLoading] = useState(Boolean(resolvedHoldId));
  const [loadError, setLoadError] = useState<ApiErrorType | null>(null);
  const [holdExpired, setHoldExpired] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [secondaryBusy, setSecondaryBusy] = useState(false);
  const [cancelOpen, setCancelOpen] = useState(false);

  const holdRef = useRef<Booking | null>(null);
  holdRef.current = hold;
  const expiredRef = useRef(false);
  const submittingRef = useRef(false);
  const loadedHoldIdRef = useRef<string | null>(null);
  const reholdKeyRef = useRef<{ fingerprint: string; key: string } | null>(null);

  const { data: concert, loading: concertLoading, error: concertError, retry: retryConcert } = useConcert(hold?.concertId);
  const {
    user,
    loading: userLoading,
    error: userError,
    retry: retryUser,
  } = useCurrentUser();

  // ---------------------------------------------------------------------------
  // Load the hold from the booking service (URL is refresh-safe).
  // ---------------------------------------------------------------------------
  useEffect(() => {
    if (!resolvedHoldId) {
      setHold(null);
      setHoldLoading(false);
      setLoadError(null);
      return undefined;
    }
    if (loadedHoldIdRef.current === resolvedHoldId && holdRef.current?.id === resolvedHoldId) {
      return undefined;
    }

    let cancelled = false;
    setHoldLoading(true);
    setLoadError(null);

    bookingService
      .getBooking(resolvedHoldId)
      .then((booking) => {
        if (cancelled) return;
        if (booking.status === 'PAID') {
          loadedHoldIdRef.current = booking.id;
          navigate(`/confirmation/${booking.id}`, { replace: true });
          return;
        }
        const expired =
          booking.status === 'EXPIRED' ||
          booking.status === 'CANCELLED' ||
          booking.status === 'PAYMENT_FAILED' ||
          new Date(booking.expiresAt).getTime() <= Date.now();

        loadedHoldIdRef.current = booking.id;
        holdRef.current = booking;
        expiredRef.current = expired;
        setHold(booking);
        setHoldExpired(expired);
        setErrorMessage(expired ? expiredMessageFor(booking.status) : null);
        setActiveHoldId(booking.id);
        hydrateSelection(booking.concertId, quantitiesFromBooking(booking));
      })
      .catch((caught) => {
        if (!cancelled) setLoadError(toApiError(caught));
      })
      .finally(() => {
        if (!cancelled) setHoldLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [resolvedHoldId, navigate, setActiveHoldId, hydrateSelection]);

  // ---------------------------------------------------------------------------
  // Hold expiry (client countdown fires; the backend remains authoritative)
  // ---------------------------------------------------------------------------
  const handleExpire = useCallback(() => {
    const current = holdRef.current;
    if (!current || current.status !== 'PENDING_PAYMENT' || expiredRef.current || submittingRef.current) return;
    expiredRef.current = true;
    setHoldExpired(true);
    setErrorMessage(
      'Your reservation expired and the held tickets were released. Your details and selection are preserved — choose “Reserve again & pay” to secure them again.',
    );
    // Ask the service for the authoritative state; this also triggers its lazy reaper.
    void bookingService
      .getBooking(current.id)
      .then((latest) => {
        holdRef.current = latest;
        setHold(latest);
      })
      .catch(() => undefined);
  }, []);

  const summaryItems: SummaryItem[] = useMemo(() => {
    if (!hold) return [];
    return ORDER_TIERS.flatMap((tierId) => {
      const item = hold.items.find((entry) => entry.tierId === tierId);
      if (!item) return [];
      return [
        {
          tierId: item.tierId,
          tierName: item.tierName,
          qty: item.qty,
          unitPriceCents: item.unitPriceCents,
          lineTotalCents: item.lineTotalCents,
        },
      ];
    });
  }, [hold]);

  // ---------------------------------------------------------------------------
  // Secondary actions: modify selection / cancel reservation
  // ---------------------------------------------------------------------------
  const handleModify = async () => {
    const current = holdRef.current;
    if (!current || !concert || secondaryBusy || submittingRef.current) return;
    setSecondaryBusy(true);
    setErrorMessage(null);
    try {
      const bookingUser = await getCurrentUser();
      if (current.status === 'PENDING_PAYMENT') {
        await bookingService.releaseHold(current.id, bookingUser.id);
      }
      setActiveHoldId(null);
      navigate(`/concerts/${concert.slug}/tickets`);
    } catch (caught) {
      setErrorMessage(toApiError(caught).message);
    } finally {
      setSecondaryBusy(false);
    }
  };

  const handleCancelReservation = async () => {
    const current = holdRef.current;
    if (!current || !concert || secondaryBusy) return;
    setSecondaryBusy(true);
    setErrorMessage(null);
    try {
      const bookingUser = await getCurrentUser();
      if (current.status === 'PENDING_PAYMENT') {
        await bookingService.releaseHold(current.id, bookingUser.id);
      }
      resetSelection();
      setCancelOpen(false);
      navigate(`/concerts/${concert.slug}/tickets`, {
        state: { flash: 'Reservation cancelled. Your held seats were released and your selection was cleared.' },
      });
    } catch (caught) {
      setCancelOpen(false);
      setErrorMessage(toApiError(caught).message);
    } finally {
      setSecondaryBusy(false);
    }
  };

  // ---------------------------------------------------------------------------
  // Confirm & pay (creates a fresh hold first if the previous one expired)
  // ---------------------------------------------------------------------------
  const handleSubmit = async (submission: CheckoutSubmission) => {
    if (submittingRef.current) return;
    const initialHold = holdRef.current;
    if (!initialHold) {
      setErrorMessage('Your reservation could not be found. Please return to seat selection and try again.');
      return;
    }

    submittingRef.current = true;
    setSubmitting(true);
    setErrorMessage(null);
    let targetHoldId: string | null = null;

    try {
      const bookingUser = await getCurrentUser();
      let currentHold = initialHold;
      const now = Date.now();
      const holdIsActive =
        currentHold.status === 'PENDING_PAYMENT' &&
        !expiredRef.current &&
        new Date(currentHold.expiresAt).getTime() > now + 300;

      if (holdIsActive) {
        targetHoldId = currentHold.id;
      } else {
        // The previous hold expired or was released: reserve the same selection
        // again before charging. Details entered in the form stay untouched.
        const items = currentHold.items.filter((item) => item.qty > 0).map((item) => ({ tierId: item.tierId, qty: item.qty }));
        if (items.length === 0) {
          throw new ApiError('INVALID_REQUEST', 'Your reservation has no tickets left. Please choose your seats again.', 400);
        }
        const fingerprint = `${currentHold.concertId}|${items.map((item) => `${item.tierId}:${item.qty}`).join(',')}`;
        if (!reholdKeyRef.current || reholdKeyRef.current.fingerprint !== fingerprint) {
          reholdKeyRef.current = { fingerprint, key: createIdempotencyKey('rehold') };
        }
        const freshHold = await bookingService.createHold(
          { concertId: currentHold.concertId, items },
          { userId: bookingUser.id, idempotencyKey: reholdKeyRef.current.key },
        );
        reholdKeyRef.current = null;
        if (freshHold.status !== 'PENDING_PAYMENT') {
          throw new ApiError('HOLD_EXPIRED', 'Those seats could not be held again. Please review the latest availability.', 409);
        }

        targetHoldId = freshHold.id;
        currentHold = freshHold;
        loadedHoldIdRef.current = freshHold.id;
        holdRef.current = freshHold;
        expiredRef.current = false;
        setHold(freshHold);
        setHoldExpired(false);
        setActiveHoldId(freshHold.id);
        hydrateSelection(freshHold.concertId, quantitiesFromBooking(freshHold));
        navigate(`/checkout?hold=${encodeURIComponent(freshHold.id)}`, { replace: true });
      }

      const country = findCountry(submission.values.countryCode);
      const phone = normalizePhone(submission.values.phoneNumber, submission.values.phoneCountry);
      const customer: CustomerDetails = {
        fullName: submission.values.fullName.trim(),
        email: submission.values.email.trim(),
        countryCode: submission.values.countryCode,
        countryName: country?.name ?? submission.values.countryCode,
        phoneCountry: submission.values.phoneCountry,
        phoneCountryCode: getDialCode(submission.values.phoneCountry),
        phoneNumber: phone.national,
        phoneE164: phone.e164,
      };

      const paid = await bookingService.confirmBooking(targetHoldId, {
        userId: bookingUser.id,
        paymentMethod: submission.values.paymentMethod,
        paymentToken: submission.paymentToken,
        customer,
      });

      if (paid.status !== 'PAID') {
        throw new ApiError('BOOKING_NOT_PAYABLE', 'Your booking could not be confirmed. Please try again.', 409);
      }

      loadedHoldIdRef.current = paid.id;
      holdRef.current = paid;
      setHold(paid);
      resetSelection();
      navigate(`/confirmation/${paid.id}`, { replace: true });
    } catch (caught) {
      const apiError = toApiError(caught);
      let reconciled = false;

      // Reconcile with the service: a timed-out request may actually have succeeded,
      // and a failed/expired hold needs its latest state reflected in the UI.
      if (targetHoldId) {
        try {
          const latest = await bookingService.getBooking(targetHoldId);
          if (latest.status === 'PAID') {
            loadedHoldIdRef.current = latest.id;
            holdRef.current = latest;
            setHold(latest);
            resetSelection();
            navigate(`/confirmation/${latest.id}`, { replace: true });
            reconciled = true;
          } else {
            holdRef.current = latest;
            setHold(latest);
            const nowExpired =
              latest.status === 'EXPIRED' ||
              latest.status === 'CANCELLED' ||
              latest.status === 'PAYMENT_FAILED';
            if (nowExpired) {
              expiredRef.current = true;
              setHoldExpired(true);
            }
          }
        } catch {
          // Keep the existing hold state; the error below explains what to do.
        }
      }
      if (reconciled) return;

      switch (apiError.code) {
        case 'PAYMENT_FAILED':
          setErrorMessage(
            'Payment was declined (simulated) and no charge was made. Your details and ticket selection are preserved, but the hold was released — choose “Reserve again & pay” to try again.',
          );
          break;
        case 'HOLD_EXPIRED':
          setErrorMessage(
            'Your reservation expired before payment was completed. Nothing was charged. Your details and selection are preserved — choose “Reserve again & pay” to secure the seats again.',
          );
          break;
        case 'SOLD_OUT':
        case 'QUANTITY_UNAVAILABLE':
          setErrorMessage(
            `${apiError.message} Your details are preserved. Use “Modify selection” to choose different tickets.`,
          );
          break;
        case 'PAYMENT_IN_PROGRESS':
          setErrorMessage('A payment for this reservation is already being processed. Please wait a moment and try again.');
          break;
        case 'BOOKING_NOT_FOUND':
          setErrorMessage('We could not find this reservation. Use “Modify selection” to choose your seats again.');
          break;
        default:
          setErrorMessage(`${apiError.message} Your details are preserved — please try again.`);
      }
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  // ---------------------------------------------------------------------------
  // Loading / error / missing reservation gates
  // ---------------------------------------------------------------------------
  if (holdLoading || (hold && concertLoading && !concert)) {
    return (
      <>
        <Navbar />
        <LoadingScreen message="Preparing secure checkout" />
      </>
    );
  }

  if (!resolvedHoldId) {
    return (
      <div className="min-h-screen bg-ink">
        <Navbar />
        <div className="container-x">
          <ErrorState
            variant="page"
            title="No active reservation"
            message="Choose your seats first — we will hold them for you while you complete checkout."
            action={
              <Link to="/#concerts" className="btn btn-primary btn-sm">
                Browse concerts
              </Link>
            }
          />
        </div>
      </div>
    );
  }

  if (loadError) {
    return (
      <div className="min-h-screen bg-ink">
        <Navbar />
        <div className="container-x">
          <ErrorState
            variant="page"
            title={loadError.code === 'BOOKING_NOT_FOUND' ? 'Reservation not found' : 'We couldn’t load your reservation'}
            message={
              loadError.code === 'BOOKING_NOT_FOUND'
                ? 'This reservation link is no longer valid. Please choose your seats again.'
                : loadError.message
            }
            code={loadError.code}
            action={
              <Link to="/#concerts" className="btn btn-primary btn-sm">
                Browse concerts
              </Link>
            }
          />
        </div>
      </div>
    );
  }

  if (userLoading) {
    return (
      <>
        <Navbar />
        <LoadingScreen message="Identifying your booking profile" />
      </>
    );
  }

  if (userError || !user) {
    return (
      <div className="min-h-screen bg-ink">
        <Navbar />
        <div className="container-x">
          <ErrorState
            variant="page"
            title="We couldn’t identify you for this booking"
            message={userError?.message ?? 'The booking service has no user available right now.'}
            code={userError?.code}
            onRetry={retryUser}
            action={
              <Link to="/#concerts" className="btn btn-secondary btn-sm">
                Browse concerts
              </Link>
            }
          />
        </div>
      </div>
    );
  }

  if (concertError || !concert || !hold) {
    return (
      <div className="min-h-screen bg-ink">
        <Navbar />
        <div className="container-x">
          <ErrorState
            variant="page"
            title="We couldn’t load the concert for this booking"
            message={concertError?.message ?? 'The concert details are temporarily unavailable.'}
            code={concertError?.code}
            onRetry={retryConcert}
            action={
              <Link to="/#concerts" className="btn btn-secondary btn-sm">
                Browse concerts
              </Link>
            }
          />
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-ink" data-testid="checkout-page">
      <Navbar />

      <main className="container-x pb-24 pt-10 xl:pt-12">
        <div className="flex flex-wrap items-end justify-between gap-8">
          <div>
            <p className="eyebrow">Secure Checkout</p>
            <h1 className="mt-4 font-display text-[52px] font-medium leading-[0.95] text-cream xl:text-[60px]">
              One last step to <span className="italic text-gold-bright">your night.</span>
            </h1>
            <p className="mt-3 max-w-[58ch] text-[13.5px] leading-relaxed text-muted">
              Complete your details and confirm payment. Your seats are held while you finish — the countdown is shown
              in your booking summary.
            </p>
          </div>

          <ol className="flex items-center gap-3 pb-1 text-[9.5px] font-bold uppercase tracking-[0.16em]" aria-label="Checkout progress">
            <li className="flex items-center gap-2 text-[#b9c9b3]">
              <span className="flex h-6 w-6 items-center justify-center rounded-full border border-[rgba(159,176,154,0.4)] bg-[rgba(159,176,154,0.1)]">
                <Check size={12} strokeWidth={2.4} aria-hidden="true" />
              </span>
              Seats
            </li>
            <li className="h-px w-7 bg-line-strong" aria-hidden="true" />
            <li className="flex items-center gap-2 text-gold" aria-current="step">
              <span className="flex h-6 w-6 items-center justify-center rounded-full border border-[rgba(214,173,101,0.55)] bg-[rgba(214,173,101,0.1)] font-mono text-[10px]">
                2
              </span>
              Checkout
            </li>
            <li className="h-px w-7 bg-line-strong" aria-hidden="true" />
            <li className="flex items-center gap-2 text-muted-2">
              <span className="flex h-6 w-6 items-center justify-center rounded-full border border-line-strong font-mono text-[10px]">
                3
              </span>
              Confirmed
            </li>
          </ol>
        </div>

        <div className="mt-8 grid grid-cols-[minmax(360px,0.82fr)_minmax(0,1.18fr)] items-start gap-9 xl:gap-12">
          {/* Persistent summary */}
          <div className="sticky top-[100px] border border-line bg-surface shadow-[0_28px_80px_-50px_rgba(0,0,0,0.8)]" data-testid="checkout-summary">
            <BookingSummary
              concert={concert}
              items={summaryItems}
              pricing={hold.pricing}
              mode="checkout"
              expiresAt={hold.expiresAt}
              onExpire={handleExpire}
              holdClosed={holdExpired}
              closedLabel={
                hold.status === 'PAYMENT_FAILED' || hold.status === 'CANCELLED'
                  ? 'Reservation released'
                  : 'Reservation expired'
              }
              onModify={() => void handleModify()}
              onCancel={() => setCancelOpen(true)}
              secondaryBusy={secondaryBusy || submitting}
            />
          </div>

          {/* Form */}
          <div>
            <CheckoutForm
              currency={hold.pricing.currency}
              totalCents={hold.pricing.totalCents}
              initialName={user.displayName}
              submitting={submitting}
              holdExpired={holdExpired}
              errorMessage={errorMessage}
              onSubmit={handleSubmit}
            />
          </div>
        </div>
      </main>

      <ConfirmDialog
        open={cancelOpen}
        title="Cancel this reservation?"
        description="Your held seats will be released immediately and your selection will be cleared. Tickets may not be available if you return later."
        confirmLabel="Cancel reservation"
        cancelLabel="Keep reservation"
        tone="danger"
        busy={secondaryBusy}
        onConfirm={() => void handleCancelReservation()}
        onCancel={() => {
          if (!secondaryBusy) setCancelOpen(false);
        }}
      />
    </div>
  );
}
