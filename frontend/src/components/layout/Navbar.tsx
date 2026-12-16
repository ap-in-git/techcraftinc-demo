import { ArrowUpRight } from 'lucide-react';
import { useEffect, useState, type MouseEvent } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import { useCurrentUser } from '../../hooks/useCurrentUser';
import { usePrefersReducedMotion } from '../../hooks/usePrefersReducedMotion';
import { cn } from '../../utils/cn';
import { Logo } from '../ui/Logo';

interface NavbarProps {
  /** `overlay` floats over the hero and turns solid on scroll. */
  variant?: 'overlay' | 'solid';
}

const navItems = [
  { label: 'Concerts', hash: '#concerts' },
  { label: 'The Arena', to: '/arena' },
  { label: 'Artists', hash: '#artists' },
  { label: 'Venue', hash: '#venue' },
] as const;

export function Navbar({ variant = 'solid' }: NavbarProps) {
  const [scrolled, setScrolled] = useState(false);
  const location = useLocation();
  const navigate = useNavigate();
  const reducedMotion = usePrefersReducedMotion();
  const { user } = useCurrentUser();
  const isHome = location.pathname === '/';

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 28);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  const solid = variant === 'solid' || scrolled;

  const handleHashClick = (event: MouseEvent<HTMLAnchorElement>, hash: string) => {
    if (!isHome) return;
    event.preventDefault();
    const target = document.querySelector(hash);
    target?.scrollIntoView({ behavior: reducedMotion ? 'auto' : 'smooth', block: 'start' });
    navigate({ pathname: '/', hash }, { replace: true });
  };

  return (
    <header
      className={cn(
        'z-50 h-[76px] w-full transition-[background-color,border-color,box-shadow] duration-500',
        variant === 'overlay' ? 'fixed inset-x-0 top-0' : 'sticky top-0',
        solid
          ? 'border-b border-line bg-[rgba(15,14,12,0.95)] shadow-[0_10px_40px_rgba(0,0,0,0.28)] backdrop-blur-md'
          : 'border-b border-transparent bg-gradient-to-b from-[rgba(8,7,6,0.72)] via-[rgba(8,7,6,0.26)] to-transparent',
      )}
    >
      <div className="mx-auto flex h-full max-w-[1480px] items-center justify-between gap-6 px-[var(--gutter)]">
        <Link to="/" aria-label="Colosseum Live — home" className="shrink-0">
          <Logo />
        </Link>

        <nav aria-label="Primary" className="hidden items-center gap-8 lg:flex xl:gap-10">
          {navItems.map((item) =>
            'to' in item ? (
              <NavLink
                key={item.label}
                to={item.to}
                className={({ isActive }) =>
                  cn(
                    'group relative py-2 text-[11px] font-semibold uppercase tracking-[0.2em] transition-colors duration-300',
                    isActive ? 'text-gold-bright' : 'text-[rgba(245,240,232,0.72)] hover:text-cream',
                  )
                }
              >
                {({ isActive }) => (
                  <>
                    {item.label}
                    <span
                      className={cn(
                        'absolute inset-x-0 -bottom-[3px] h-px origin-left bg-gold transition-transform duration-300',
                        isActive ? 'scale-x-100' : 'scale-x-0 group-hover:scale-x-100',
                      )}
                      aria-hidden="true"
                    />
                  </>
                )}
              </NavLink>
            ) : (
              <Link
                key={item.label}
                to={`/${item.hash}`}
                onClick={(event) => handleHashClick(event, item.hash)}
                className="group relative py-2 text-[11px] font-semibold uppercase tracking-[0.2em] text-[rgba(245,240,232,0.72)] transition-colors duration-300 hover:text-cream"
              >
                {item.label}
                <span
                  className="absolute inset-x-0 -bottom-[3px] h-px origin-left scale-x-0 bg-gold transition-transform duration-300 group-hover:scale-x-100"
                  aria-hidden="true"
                />
              </Link>
            ),
          )}
        </nav>

        <div className="flex shrink-0 items-center gap-4 xl:gap-6">
          {user && (
            <div className="hidden items-center gap-2.5 xl:flex" title="Booking user provided by the ticket service — no sign-in required">
              <span className="flex h-8 w-8 items-center justify-center rounded-full border border-[rgba(214,173,101,0.35)] bg-[rgba(214,173,101,0.09)] text-[10px] font-bold tracking-[0.06em] text-gold">
                {user.initials}
              </span>
              <span className="leading-tight">
                <span className="block text-[9px] font-semibold uppercase tracking-[0.18em] text-muted">Booking as</span>
                <span className="block text-[11.5px] font-medium text-cream">{user.displayName}</span>
              </span>
            </div>
          )}
          <Link
            to="/concerts/midnight-sky-tour/tickets"
            className="btn btn-primary btn-sm group"
            aria-label="Book tickets for Midnight Sky Tour"
          >
            Book Tickets
            <ArrowUpRight
              size={14}
              className="transition-transform duration-300 group-hover:translate-x-0.5 group-hover:-translate-y-0.5"
              aria-hidden="true"
            />
          </Link>
        </div>
      </div>
    </header>
  );
}
