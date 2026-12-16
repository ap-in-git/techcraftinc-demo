import type { Booking } from '../types/booking';
import type { Concert } from '../types/concert';
import { formatMoney } from './currency';
import { formatEventDateLong, formatEventTime, getLocalTimeZone } from './date';
import { generateQrMatrix } from './qr';

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function wrapText(text: string, maxChars: number): string[] {
  const words = text.split(/\s+/);
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (candidate.length > maxChars && current) {
      lines.push(current);
      current = word;
    } else {
      current = candidate;
    }
  }
  if (current) lines.push(current);
  return lines;
}

function buildQrSvg(seed: string, x: number, y: number, size: number): string {
  const matrix = generateQrMatrix(seed, 25);
  const quiet = 2;
  const total = matrix.length + quiet * 2;
  const cell = size / total;
  let rects = '';
  matrix.forEach((row, rowIndex) => {
    row.forEach((filled, colIndex) => {
      if (!filled) return;
      const rx = x + (colIndex + quiet) * cell;
      const ry = y + (rowIndex + quiet) * cell;
      rects += `<rect x="${rx.toFixed(2)}" y="${ry.toFixed(2)}" width="${(cell + 0.2).toFixed(2)}" height="${(cell + 0.2).toFixed(2)}" fill="#17130d"/>`;
    });
  });
  return `<rect x="${x}" y="${y}" width="${size}" height="${size}" fill="#f5efe2"/>${rects}`;
}

/**
 * Generates a self-contained, print-ready SVG ticket and triggers a browser
 * download. Working in SVG keeps the ticket crisp at any size and avoids any
 * extra dependency.
 */
export function buildTicketSvg(booking: Booking, concert: Concert): string {
  const width = 1400;
  const height = 820;
  const currency = booking.currency;
  const totalQty = booking.items.reduce((sum, item) => sum + item.qty, 0);
  const localZone = getLocalTimeZone();
  const dateLong = formatEventDateLong(concert.startsAt);
  const time = formatEventTime(concert.startsAt);
  const paidAt = booking.paidAt ? formatEventDateLong(booking.paidAt) : '—';
  const customerName = booking.customer?.fullName ?? 'Guest';
  const customerEmail = booking.customer?.email ?? '';
  const descriptionLines = wrapText(concert.tagline, 54);

  const itemsMarkup = booking.items
    .map((item, index) => {
      const y = 486 + index * 38;
      return `
        <text x="96" y="${y}" font-family="Helvetica, Arial, sans-serif" font-size="17" font-weight="700" fill="#F5F0E8">${escapeXml(item.tierName)}</text>
        <text x="96" y="${y + 20}" font-family="Helvetica, Arial, sans-serif" font-size="12.5" fill="#948B7D">${item.qty} × ${escapeXml(formatMoney(item.unitPriceCents, currency))}</text>
        <text x="816" y="${y + 8}" text-anchor="end" font-family="'Courier New', monospace" font-size="17" fill="#F5F0E8">${escapeXml(formatMoney(item.lineTotalCents, currency))}</text>
      `;
    })
    .join('');

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="Colosseum Live digital ticket ${escapeXml(booking.reference)}">
  <defs>
    <radialGradient id="bgGlow" cx="50%" cy="20%" r="80%">
      <stop offset="0%" stop-color="#2a2117"/>
      <stop offset="55%" stop-color="#15120f"/>
      <stop offset="100%" stop-color="#0c0b09"/>
    </radialGradient>
    <linearGradient id="goldRule" x1="0" x2="1">
      <stop offset="0%" stop-color="#D6AD65" stop-opacity="0"/>
      <stop offset="20%" stop-color="#D6AD65"/>
      <stop offset="80%" stop-color="#D6AD65"/>
      <stop offset="100%" stop-color="#D6AD65" stop-opacity="0"/>
    </linearGradient>
  </defs>

  <rect width="${width}" height="${height}" fill="url(#bgGlow)"/>

  <!-- Outer frame -->
  <rect x="28" y="28" width="${width - 56}" height="${height - 56}" fill="none" stroke="#3d372e" stroke-width="1.5"/>
  <rect x="40" y="40" width="${width - 80}" height="${height - 80}" fill="none" stroke="#D6AD65" stroke-opacity="0.28" stroke-width="1"/>

  <!-- Brand header -->
  <g transform="translate(84, 76)">
    <path d="M4 44V22C4 11 12 3 22 3s18 8 18 19v22" fill="none" stroke="#D6AD65" stroke-width="2"/>
    <path d="M12 44V24c0-6 4.5-11 10-11s10 5 10 11v20" fill="none" stroke="#C6A77A" stroke-width="2"/>
    <path d="M19 44V28c0-2 1.3-3.5 3-3.5S25 26 25 28v16" fill="#D6AD65"/>
    <path d="M0 44h44" stroke="#D6AD65" stroke-width="2"/>
    <text x="62" y="23" font-family="Georgia, 'Times New Roman', serif" font-size="24" font-weight="700" letter-spacing="4" fill="#F5F0E8">COLOSSEUM</text>
    <text x="62" y="43" font-family="Helvetica, Arial, sans-serif" font-size="11" font-weight="700" letter-spacing="6" fill="#D6AD65">LIVE · MMXXVII SEASON</text>
  </g>
  <text x="${width - 84}" y="102" text-anchor="end" font-family="Helvetica, Arial, sans-serif" font-size="11.5" font-weight="700" letter-spacing="3" fill="#948B7D">E-TICKET · ADMIT ${totalQty}</text>

  <!-- Perforation divider -->
  <line x1="888" y1="62" x2="888" y2="${height - 62}" stroke="#4a4236" stroke-width="1.5" stroke-dasharray="6 8"/>
  <circle cx="888" cy="58" r="16" fill="#0c0b09" stroke="#3d372e"/>
  <circle cx="888" cy="${height - 58}" r="16" fill="#0c0b09" stroke="#3d372e"/>

  <!-- Event information -->
  <text x="88" y="190" font-family="Helvetica, Arial, sans-serif" font-size="12" font-weight="700" letter-spacing="4" fill="#D6AD65">${escapeXml(concert.category.toUpperCase())} · ${escapeXml(concert.venue.city.toUpperCase())}</text>
  <text x="88" y="258" font-family="Georgia, 'Times New Roman', serif" font-size="64" fill="#F5F0E8">${escapeXml(concert.title)}</text>
  <text x="88" y="304" font-family="Georgia, 'Times New Roman', serif" font-style="italic" font-size="34" fill="#E8C583">${escapeXml(concert.artist)}</text>
  ${descriptionLines
    .map(
      (line, index) =>
        `<text x="88" y="${350 + index * 24}" font-family="Helvetica, Arial, sans-serif" font-size="14.5" fill="#A79D8E">${escapeXml(line)}</text>`,
    )
    .join('')}

  <!-- Date / time / venue -->
  <line x1="88" y1="398" x2="816" y2="398" stroke="#2a2620" stroke-width="1"/>
  <text x="88" y="424" font-family="Helvetica, Arial, sans-serif" font-size="9.5" font-weight="700" letter-spacing="2.5" fill="#6F675C">DATE</text>
  <text x="88" y="446" font-family="Helvetica, Arial, sans-serif" font-size="14" fill="#F5F0E8">${escapeXml(dateLong)}</text>
  <text x="390" y="424" font-family="Helvetica, Arial, sans-serif" font-size="9.5" font-weight="700" letter-spacing="2.5" fill="#6F675C">TIME · YOUR LOCAL TIMEZONE</text>
  <text x="390" y="446" font-family="Helvetica, Arial, sans-serif" font-size="14" fill="#F5F0E8">${escapeXml(time)}</text>
  <text x="650" y="424" font-family="Helvetica, Arial, sans-serif" font-size="9.5" font-weight="700" letter-spacing="2.5" fill="#6F675C">VENUE</text>
  <text x="650" y="446" font-family="Helvetica, Arial, sans-serif" font-size="14" fill="#F5F0E8">${escapeXml(concert.venue.name)}</text>

  <!-- Line items -->
  ${itemsMarkup}
  <line x1="88" y1="620" x2="816" y2="620" stroke="#3d372e" stroke-width="1"/>
  <text x="88" y="654" font-family="Helvetica, Arial, sans-serif" font-size="11" font-weight="700" letter-spacing="2.5" fill="#D6AD65">TOTAL PAID</text>
  <text x="816" y="660" text-anchor="end" font-family="Georgia, 'Times New Roman', serif" font-size="42" fill="#F5F0E8">${escapeXml(formatMoney(booking.pricing.totalCents, currency))}</text>

  <!-- Attendee -->
  <text x="88" y="710" font-family="Helvetica, Arial, sans-serif" font-size="9.5" font-weight="700" letter-spacing="2.5" fill="#6F675C">TICKET HOLDER</text>
  <text x="88" y="732" font-family="Helvetica, Arial, sans-serif" font-size="14" fill="#F5F0E8">${escapeXml(customerName)}</text>
  <text x="330" y="732" font-family="Helvetica, Arial, sans-serif" font-size="13" fill="#948B7D">${escapeXml(customerEmail)}</text>
  <text x="88" y="756" font-family="Helvetica, Arial, sans-serif" font-size="10.5" fill="#6F675C">Booked ${escapeXml(paidAt)} · Display timezone ${escapeXml(localZone)} · ${escapeXml(booking.payment?.providerRef ?? 'simulated payment')}</text>

  <!-- QR stub -->
  <text x="948" y="116" font-family="Helvetica, Arial, sans-serif" font-size="11" font-weight="700" letter-spacing="3.5" fill="#D6AD65">YOUR DIGITAL TICKET</text>
  <text x="948" y="156" font-family="Georgia, 'Times New Roman', serif" font-size="30" fill="#F5F0E8">${escapeXml(booking.reference)}</text>
  <text x="948" y="180" font-family="Helvetica, Arial, sans-serif" font-size="12" fill="#948B7D">Present this code at the golden gate.</text>

  ${buildQrSvg(`${booking.id}:${booking.reference}`, 956, 216, 316)}

  <rect x="956" y="560" width="316" height="62" fill="#17140f" stroke="#3d372e"/>
  <text x="974" y="585" font-family="Helvetica, Arial, sans-serif" font-size="10" font-weight="700" letter-spacing="2.5" fill="#6F675C">ADMISSION</text>
  <text x="974" y="607" font-family="Georgia, 'Times New Roman', serif" font-size="21" fill="#F5F0E8">${totalQty} ${totalQty === 1 ? 'ticket' : 'tickets'} · ${escapeXml(concert.venue.name)}</text>

  <text x="948" y="662" font-family="Helvetica, Arial, sans-serif" font-size="11.5" fill="#948B7D">${booking.items.map((item) => `${item.qty}× ${escapeXml(item.tierName)}`).join('  ·  ')}</text>
  <text x="948" y="686" font-family="Helvetica, Arial, sans-serif" font-size="11.5" fill="#948B7D">Doors open ${escapeXml(formatEventTime(concert.doorsOpen))} · ${escapeXml(concert.venue.address)}</text>

  <line x1="948" y1="704" x2="1260" y2="704" stroke="#2a2620"/>
  <text x="948" y="728" font-family="Helvetica, Arial, sans-serif" font-size="10" font-weight="700" letter-spacing="2" fill="#6F675C">DEMO TICKET · NO REAL ADMISSION</text>
  <text x="948" y="746" font-family="Helvetica, Arial, sans-serif" font-size="10" fill="#6F675C">QR graphic is a placeholder for the future signed pass.</text>
</svg>`;
}

export function downloadTicket(booking: Booking, concert: Concert): void {
  const svg = buildTicketSvg(booking, concert);
  const blob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  const safeSlug = concert.slug.replace(/[^a-z0-9-]/gi, '');
  link.href = url;
  link.download = `colosseum-live-${safeSlug}-${booking.reference}.svg`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
