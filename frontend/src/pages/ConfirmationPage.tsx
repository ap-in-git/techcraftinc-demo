import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { BookingConfirmation } from '../components/BookingConfirmation';
import { Footer } from '../components/layout/Footer';
import { Navbar } from '../components/layout/Navbar';
import { ErrorState } from '../components/ui/ErrorState';
import { LoadingScreen } from '../components/ui/LoadingScreen';
import { useConcert } from '../hooks/useConcerts';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { ApiError, toApiError } from '../services/api/errors';
import { bookingService } from '../services/bookingService';
import type { Booking } from '../types/booking';

export default function ConfirmationPage() {
  const { bookingId } = useParams<{ bookingId: string }>();
  const [booking, setBooking] = useState<Booking | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<ApiError | null>(null);
  const { data: concert, loading: concertLoading, error: concertError, retry: retryConcert } = useConcert(booking?.concertId);

  useDocumentTitle(booking ? `Booking confirmed — ${booking.reference}` : 'Booking confirmation');

  useEffect(() => {
    let cancelled = false;
    if (!bookingId) {
      setError(new ApiError('BOOKING_NOT_FOUND', 'No booking was specified.', 404));
      setLoading(false);
      return undefined;
    }

    setLoading(true);
    setError(null);

    bookingService
      .getBooking(bookingId)
      .then((result) => {
        if (cancelled) return;
        if (result.status !== 'PAID') {
          const code = result.status === 'EXPIRED' || result.status === 'CANCELLED' ? 'HOLD_EXPIRED' : 'BOOKING_NOT_PAYABLE';
          setError(
            new ApiError(
              code,
              result.status === 'EXPIRED' || result.status === 'CANCELLED'
                ? 'This reservation expired or was cancelled before payment was completed.'
                : 'This booking has not been paid yet. Return to checkout to complete it.',
              409,
            ),
          );
          return;
        }
        setBooking(result);
      })
      .catch((caught) => {
        if (!cancelled) setError(toApiError(caught));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [bookingId]);

  if (loading || (booking && concertLoading && !concert)) {
    return (
      <>
        <Navbar />
        <LoadingScreen message="Confirming your tickets" />
      </>
    );
  }

  if (error || !booking) {
    return (
      <div className="min-h-screen bg-ink">
        <Navbar />
        <div className="container-x">
          <ErrorState
            variant="page"
            title={error?.code === 'BOOKING_NOT_FOUND' ? 'We couldn’t find that booking' : 'This booking isn’t ready yet'}
            message={
              error?.code === 'BOOKING_NOT_FOUND'
                ? 'Check your confirmation email for the correct link, or explore upcoming concerts to plan your next night at the arena.'
                : error?.message ?? 'Complete checkout to receive your tickets and booking reference.'
            }
            code={error?.code}
            action={
              <>
                <Link to="/#concerts" className="btn btn-primary btn-sm">
                  Explore concerts
                </Link>
                <Link to="/" className="btn btn-secondary btn-sm">
                  Return home
                </Link>
              </>
            }
          />
        </div>
        <Footer />
      </div>
    );
  }

  if (concertError || !concert) {
    return (
      <div className="min-h-screen bg-ink">
        <Navbar />
        <div className="container-x">
          <ErrorState
            variant="page"
            title="Your booking is confirmed, but the concert details could not be loaded"
            message={concertError?.message ?? 'Please try again in a moment.'}
            code={concertError?.code}
            onRetry={retryConcert}
            action={
              <Link to="/" className="btn btn-primary btn-sm">
                Return home
              </Link>
            }
          />
        </div>
        <Footer />
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-ink" data-testid="confirmation-page">
      <Navbar />
      <BookingConfirmation booking={booking} concert={concert} />
      <Footer />
    </div>
  );
}
