export interface MacroDriverMove {
  key: 'USDINR' | 'BRENT' | 'US10Y' | 'DXY' | 'NASDAQ' | 'GOLD' | 'COPPER' | 'US_VIX';
  changePct: number | null;
  level: number | null;
}

export interface SectorTransmissionImpact {
  sector: string;
  netScore: number; // -100..+100
  bias: 'TAILWIND' | 'NEUTRAL' | 'HEADWIND';
  drivers: string[];
}

export interface MacroTransmissionResult {
  sectorImpacts: SectorTransmissionImpact[];
  tailwindSectors: string[];
  headwindSectors: string[];
  openImpactBullets: string[];
}

interface RuleEdge {
  driver: MacroDriverMove['key'];
  sector: string;
  weight: number; // positive = driver UP helps sector; negative = driver UP hurts sector
  noteUp: string;
  noteDown: string;
}

const TRANSMISSION_RULES: RuleEdge[] = [
  { driver: 'USDINR', sector: 'Information Technology', weight: 1.0, noteUp: 'Weaker INR boosts IT export margins', noteDown: 'Stronger INR trims IT export realization' },
  { driver: 'USDINR', sector: 'Pharma & Healthcare', weight: 0.85, noteUp: 'Weaker INR aids US pharma exports', noteDown: 'Stronger INR slightly trims pharma exports' },
  { driver: 'USDINR', sector: 'Oil & Gas (OMCs)', weight: -0.9, noteUp: 'Weaker INR raises crude import bill', noteDown: 'Stronger INR eases OMC import cost' },
  { driver: 'BRENT', sector: 'Paints & Chemicals', weight: -1.0, noteUp: 'Higher Brent squeezes crude-derivative margins', noteDown: 'Lower Brent expands paint/chemical margins' },
  { driver: 'BRENT', sector: 'Aviation & Tyres', weight: -0.9, noteUp: 'Higher Brent raises ATF/rubber costs', noteDown: 'Lower Brent cuts fuel/input cost' },
  { driver: 'BRENT', sector: 'Oil & Gas (OMCs)', weight: -0.8, noteUp: 'Higher crude pressures marketing margins', noteDown: 'Lower crude boosts OMC spreads' },
  { driver: 'BRENT', sector: 'Upstream Energy', weight: 1.0, noteUp: 'Higher Brent lifts upstream realization', noteDown: 'Lower Brent weighs on upstream revenue' },
  { driver: 'US10Y', sector: 'Financials & NBFCs', weight: -0.65, noteUp: 'Higher US yields pressure FII bank flows', noteDown: 'Easing US yields support FII financial flows' },
  { driver: 'US10Y', sector: 'Real Estate', weight: -0.7, noteUp: 'Higher global yields weigh on rate-sensitives', noteDown: 'Lower global yields lift rate-sensitives' },
  { driver: 'US10Y', sector: 'Information Technology', weight: -0.55, noteUp: 'Higher US yields compress growth multiples', noteDown: 'Lower US yields support IT multiples' },
  { driver: 'DXY', sector: 'Metals & Mining', weight: -0.85, noteUp: 'Stronger USD weighs on global metals', noteDown: 'Softer USD boosts metals prices' },
  { driver: 'DXY', sector: 'Financials & NBFCs', weight: -0.55, noteUp: 'Stronger DXY drives EM FII outflows', noteDown: 'Softer DXY eases EM outflow pressure' },
  { driver: 'NASDAQ', sector: 'Information Technology', weight: 1.0, noteUp: 'Strong Nasdaq signals gap-up tailwind for NIFTY IT', noteDown: 'Weak Nasdaq signals gap-down drag for NIFTY IT' },
  { driver: 'COPPER', sector: 'Metals & Mining', weight: 0.9, noteUp: 'Rising Copper signals global industrial demand', noteDown: 'Falling Copper flags industrial demand slowdown' },
  { driver: 'GOLD', sector: 'Jewellery & Gold Finance', weight: 0.75, noteUp: 'Firm Gold supports jewellery/gold-loan AUM', noteDown: 'Softer Gold eases jewellery inventory gains' },
  { driver: 'US_VIX', sector: 'High-Beta & Midcaps', weight: -0.95, noteUp: 'Spiking US VIX triggers risk-off India open', noteDown: 'Falling US VIX calms global risk appetite' },
];

export function computeMacroTransmission(moves: MacroDriverMove[]): MacroTransmissionResult {
  const byKey = new Map(moves.map((m) => [m.key, m]));
  const sectorScore = new Map<string, { score: number; drivers: string[] }>();
  const bullets: string[] = [];

  for (const edge of TRANSMISSION_RULES) {
    const mv = byKey.get(edge.driver);
    if (!mv || mv.changePct === null || !Number.isFinite(mv.changePct)) continue;
    const chg = mv.changePct;
    if (Math.abs(chg) < 0.15) continue; // ignore noise

    const contrib = Math.max(-45, Math.min(45, chg * 14 * edge.weight));
    const entry = sectorScore.get(edge.sector) ?? { score: 0, drivers: [] };
    entry.score += contrib;
    const note = `${edge.driver} ${chg >= 0 ? '+' : ''}${chg.toFixed(2)}% → ${chg >= 0 ? edge.noteUp : edge.noteDown}`;
    entry.drivers.push(note);
    sectorScore.set(edge.sector, entry);
  }

  const sectorImpacts: SectorTransmissionImpact[] = Array.from(sectorScore.entries())
    .map(([sector, v]) => {
      const clamped = Math.round(Math.max(-100, Math.min(100, v.score)));
      return {
        sector,
        netScore: clamped,
        bias: clamped >= 10 ? ('TAILWIND' as const) : clamped <= -10 ? ('HEADWIND' as const) : ('NEUTRAL' as const),
        drivers: v.drivers.slice(0, 3),
      };
    })
    .sort((a, b) => b.netScore - a.netScore);

  const tailwindSectors = sectorImpacts.filter((s) => s.bias === 'TAILWIND').map((s) => s.sector);
  const headwindSectors = sectorImpacts.filter((s) => s.bias === 'HEADWIND').map((s) => s.sector);

  const nasdaq = byKey.get('NASDAQ')?.changePct;
  const brent = byKey.get('BRENT')?.changePct;
  const usdinr = byKey.get('USDINR')?.changePct;
  const dxy = byKey.get('DXY')?.changePct;
  if (nasdaq !== null && nasdaq !== undefined && Math.abs(nasdaq) >= 0.4) {
    bullets.push(`Nasdaq ${nasdaq >= 0 ? '+' : ''}${nasdaq.toFixed(2)}% overnight → ${nasdaq >= 0 ? 'Tailwind' : 'Headwind'} for NIFTY IT at open.`);
  }
  if (brent !== null && brent !== undefined && Math.abs(brent) >= 0.6) {
    bullets.push(`Brent Crude ${brent >= 0 ? '+' : ''}${brent.toFixed(2)}% → ${brent >= 0 ? 'Margin pressure on Paints/Aviation/OMCs' : 'Tailwind for Paints, Aviation & OMCs'}.`);
  }
  if (usdinr !== null && usdinr !== undefined && Math.abs(usdinr) >= 0.2) {
    bullets.push(`USD/INR ${usdinr >= 0 ? '+' : ''}${usdinr.toFixed(2)}% → ${usdinr >= 0 ? 'Export boost for IT & Pharma' : 'Mild relief for importers & OMCs'}.`);
  }
  if (dxy !== null && dxy !== undefined && Math.abs(dxy) >= 0.25) {
    bullets.push(`DXY ${dxy >= 0 ? '+' : ''}${dxy.toFixed(2)}% → ${dxy >= 0 ? 'Watch FII outflow pressure on Financials/Metals' : 'Supportive global liquidity for EM equities'}.`);
  }

  return { sectorImpacts, tailwindSectors, headwindSectors, openImpactBullets: bullets };
}
