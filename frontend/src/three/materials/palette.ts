import type { TicketTierId } from '../../types/concert';

/** Elliptical arenas use one shared aspect ratio (z radius = x radius × aspect). */
export const ARENA_ASPECT = 0.74;

export const SCENE_COLORS = {
  background: '#090807',
  fog: '#0b0907',
  sandstone: '#9c8465',
  sandstoneLight: '#b29a79',
  sandstoneDark: '#6f5d49',
  travertine: '#8a7459',
  gold: '#d6ad65',
  goldBright: '#f1d08c',
  bronze: '#b77b48',
  ga: '#89918b',
  marble: '#e8ddc8',
  stageDark: '#14110d',
  metalDark: '#1d1a16',
} as const;

export const TIER_COLORS: Record<TicketTierId, string> = {
  vip: '#d6ad65',
  'front-row': '#b77b48',
  ga: '#89918b',
};

export const CAMERA_FOV = 38;

export const OVERVIEW_TARGET: [number, number, number] = [0, 0.7, 0];

/** Camera offsets relative to the look-at point when focusing each tier. */
export const FOCUS_PRESETS: Record<
  TicketTierId,
  { target: [number, number, number]; position: [number, number, number] }
> = {
  vip: {
    target: [0.4, 1.0, 0.2],
    position: [6.6, 9.5, 8.2],
  },
  'front-row': {
    target: [0.3, 0.7, 0.2],
    position: [7.95, 11.1, 9.98],
  },
  ga: {
    target: [0, 0.7, 0.2],
    position: [9.06, 13.05, 11.8],
  },
};
