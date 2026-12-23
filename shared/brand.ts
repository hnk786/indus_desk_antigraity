/**
 * Single source of truth for user-facing brand names across frontend and backend.
 * Internal SQLite DB filenames, REST API routes, and localStorage keys remain
 * intentionally unchanged to preserve all historical data and saved settings.
 */
export const BRAND = {
  name: 'VectorEdge',
  shortName: 'VectorEdge',
  slug: 'vectoredge',
  upperMark: 'VECTOREDGE',
  terminalTitle: 'VECTOREDGE // TERMINAL',
  tagline: 'Institutional Indian Equity, F&O & Quant Research',
  fullTitle: 'VectorEdge — Institutional Indian Equity & MF Research',
  engines: {
    orb: {
      name: 'ORB Strike',
      shortName: 'ORB Strike',
      tabLabel: 'ORB Strike · 15m + BTST',
      badge: 'ORB ✓',
      conflictBadge: 'ORB ✗',
    },
    momentum: {
      name: 'Momentum Flow',
      shortName: 'Momentum Flow',
      tabLabel: 'Momentum Flow',
      badge: 'Flow ✓',
    },
    desk: {
      name: 'Edge Desk',
      shortName: 'Edge Desk',
    },
    thetaDesk: {
      name: 'Theta Desk',
      shortName: 'Theta Desk',
    },
  },
} as const;
