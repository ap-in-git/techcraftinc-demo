import { ArrowUpRight, MapPin } from 'lucide-react';
import type { MouseEvent } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { Logo } from '../ui/Logo';

const EXPLORE_LINKS = [
  { label: 'Concerts', to: '/#concerts' },
  { label: 'The Arena', to: '/arena' },
  { label: 'Artists', to: '/#artists' },
  { label: 'Venue', to: '/#venue' },
];

export function Footer() {
  const location = useLocation();
  const navigate = useNavigate();
  const isHome = location.pathname === '/';

  const handleHashLink = (event: MouseEvent<HTMLAnchorElement>, to: string) => {
    const [path, hash] = to.split('#');
    if (!isHome || path !== '/') return;
    event.preventDefault();
    document.getElementById(hash)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    navigate({ pathname: '/', hash: `#${hash}` }, { replace: true });
  };

  const handleClearSelection = () => {
    try {
      window.sessionStorage.removeItem('colosseum-live.selection.v1');
    } catch {
      // ignore
    }
    navigate('/');
    window.location.reload();
  };

  return (
    <footer className="relative border-t border-line bg-[#0d0c0a]">
      <div className="mx-auto max-w-[1440px] px-[var(--gutter)] pb-8 pt-16">
        <div className="grid grid-cols-[1.5fr_0.8fr_1fr_1.1fr] gap-12">
          <div>
            <Link to="/" aria-label="Colosseum Live — home">
              <Logo />
            </Link>
            <p className="mt-6 max-w-[34ch] text-[13.5px] leading-relaxed text-muted">
              Where two thousand years of spectacle meet the sound of now. Six unforgettable nights beneath the
              arches of Rome.
            </p>
            <p className="mt-6 font-mark text-[10px] uppercase tracking-[0.3em] text-gold/80">
              MMXXVII Season
            </p>
          </div>

          <div>
            <p className="text-[10px] font-bold uppercase tracking-[0.22em] text-muted-2">Explore</p>
            <ul className="mt-5 space-y-3">
              {EXPLORE_LINKS.map((link) => (
                <li key={link.label}>
                  <Link
                    to={link.to}
                    onClick={(event) => handleHashLink(event, link.to)}
                    className="text-[13px] text-[rgba(245,240,232,0.74)] transition-colors hover:text-gold-bright"
                  >
                    {link.label}
                  </Link>
                </li>
              ))}
            </ul>
          </div>

          <div>
            <p className="text-[10px] font-bold uppercase tracking-[0.22em] text-muted-2">Your visit</p>
            <ul className="mt-5 space-y-3 text-[13px] leading-relaxed text-[rgba(245,240,232,0.74)]">
              <li>Doors open 90 minutes before showtime</li>
              <li>All evenings are rain or shine</li>
              <li>Digital tickets accepted at every gate</li>
            </ul>
          </div>

          <div>
            <p className="text-[10px] font-bold uppercase tracking-[0.22em] text-muted-2">The Amphitheatrum</p>
            <p className="mt-5 flex items-start gap-2.5 text-[13px] leading-relaxed text-[rgba(245,240,232,0.74)]">
              <MapPin size={14} className="mt-1 shrink-0 text-gold" aria-hidden="true" />
              <span>
                Piazza del Colosseo, 1
                <br />
                00184 Roma RM, Italia
              </span>
            </p>
            <a
              href="mailto:concierge@colosseumlive.example"
              className="mt-4 inline-flex items-center gap-2 text-[12.5px] text-gold transition-colors hover:text-gold-bright"
            >
              concierge@colosseumlive.example
              <ArrowUpRight size={12} aria-hidden="true" />
            </a>
          </div>
        </div>

        <div className="mt-14 flex items-center justify-between gap-6 border-t border-line pt-6 text-[10.5px] uppercase tracking-[0.16em] text-muted-2">
          <p>© 2027 Colosseum Live · A frontend demonstration experience</p>
          <div className="flex items-center gap-6">
            <span>Live availability from the ticket service · Simulated payments</span>
            <button
              type="button"
              onClick={handleClearSelection}
              className="text-muted underline-offset-4 transition-colors hover:text-gold hover:underline"
            >
              Clear saved selection
            </button>
          </div>
        </div>
      </div>
    </footer>
  );
}
