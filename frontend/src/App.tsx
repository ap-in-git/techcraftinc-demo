import { AnimatePresence, MotionConfig, motion } from 'framer-motion';
import { Suspense, lazy, useEffect, type ReactNode } from 'react';
import { Route, Routes, useLocation } from 'react-router-dom';
import { LoadingScreen } from './components/ui/LoadingScreen';
import { TicketSelectionProvider } from './features/tickets/TicketSelectionContext';

const HomePage = lazy(() => import('./pages/HomePage'));
const ConcertDetailsPage = lazy(() => import('./pages/ConcertDetailsPage'));
const TicketsPage = lazy(() => import('./pages/TicketsPage'));
const ArenaPage = lazy(() => import('./pages/ArenaPage'));
const CheckoutPage = lazy(() => import('./pages/CheckoutPage'));
const ConfirmationPage = lazy(() => import('./pages/ConfirmationPage'));
const NotFoundPage = lazy(() => import('./pages/NotFoundPage'));

function PageTransition({ children }: { children: ReactNode }) {
  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.28, ease: 'easeOut' }}
    >
      {children}
    </motion.div>
  );
}

function ScrollToTop() {
  const { pathname, hash } = useLocation();

  useEffect(() => {
    if (!hash) window.scrollTo(0, 0);
  }, [pathname, hash]);

  return null;
}

export default function App() {
  const location = useLocation();

  return (
    <MotionConfig reducedMotion="user">
      <TicketSelectionProvider>
        <ScrollToTop />
        <Suspense fallback={<LoadingScreen message="Opening the gates" />}>
          <AnimatePresence mode="wait" initial={false}>
            <Routes location={location} key={location.pathname}>
              <Route
                path="/"
                element={
                  <PageTransition>
                    <HomePage />
                  </PageTransition>
                }
              />
              <Route
                path="/concerts/:slug"
                element={
                  <PageTransition>
                    <ConcertDetailsPage />
                  </PageTransition>
                }
              />
              <Route
                path="/concerts/:slug/tickets"
                element={
                  <PageTransition>
                    <TicketsPage />
                  </PageTransition>
                }
              />
              <Route
                path="/arena"
                element={
                  <PageTransition>
                    <ArenaPage />
                  </PageTransition>
                }
              />
              <Route
                path="/checkout"
                element={
                  <PageTransition>
                    <CheckoutPage />
                  </PageTransition>
                }
              />
              <Route
                path="/confirmation/:bookingId"
                element={
                  <PageTransition>
                    <ConfirmationPage />
                  </PageTransition>
                }
              />
              <Route
                path="*"
                element={
                  <PageTransition>
                    <NotFoundPage />
                  </PageTransition>
                }
              />
            </Routes>
          </AnimatePresence>
        </Suspense>
      </TicketSelectionProvider>
    </MotionConfig>
  );
}
