import { ArrowLeft, Compass } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Footer } from '../components/layout/Footer';
import { Navbar } from '../components/layout/Navbar';
import { useDocumentTitle } from '../hooks/useDocumentTitle';

export default function NotFoundPage() {
  useDocumentTitle('Page not found');
  return (
    <div className="flex min-h-screen flex-col bg-ink">
      <Navbar />
      <main className="bg-grain-radial flex flex-1 items-center justify-center px-6 py-24">
        <div className="max-w-[600px] text-center">
          <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-full border border-[rgba(214,173,101,0.4)] bg-[rgba(214,173,101,0.07)] text-gold">
            <Compass size={26} strokeWidth={1.5} aria-hidden="true" />
          </div>
          <p className="eyebrow eyebrow--plain mt-7 text-[10px]">Error · Gate not found</p>
          <h1 className="mt-4 font-display text-[64px] font-medium leading-[0.95] text-cream">
            This arch leads <span className="italic text-gold-bright">nowhere.</span>
          </h1>
          <p className="mx-auto mt-5 max-w-[44ch] text-[14.5px] leading-relaxed text-muted">
            The page you were looking for has moved, or perhaps it never existed. The arena, however, is still waiting.
          </p>
          <div className="mt-8 flex flex-wrap items-center justify-center gap-4">
            <Link to="/" className="btn btn-primary">
              <ArrowLeft size={15} aria-hidden="true" />
              Return Home
            </Link>
            <Link to="/arena" className="btn btn-secondary">
              Explore the Arena
            </Link>
          </div>
        </div>
      </main>
      <Footer />
    </div>
  );
}
