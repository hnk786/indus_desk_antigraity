import type { Suite5Config, Suite5SentimentProxy, Suite5SentimentSummary } from './types.ts';

/**
 * Computes the Suite 5 daily risk-on / risk-off sentiment score (-100..+100)
 * from the 4 Indian market proxies: INDIAVIX, NIFTY, USDINR, BANKNIFTY.
 */
export function computeSuite5Sentiment(params: {
  proxies: Array<{
    id: string;
    label: string;
    price: number | null;
    chgPct: number | null;
    aboveEma20?: boolean | null;
    invertRiskOff: boolean;
    weight: number;
  }>;
  cfg: Suite5Config;
}): Suite5SentimentSummary {
  const { cfg } = params;
  if (!cfg.snOn) {
    return { score: null, label: 'N/A', detail: 'Disabled', proxies: [] };
  }

  let wSum = 0;
  let num = 0;
  const enriched: Suite5SentimentProxy[] = [];
  const detailParts: string[] = [];

  for (const p of params.proxies) {
    const chg = p.chgPct;
    let component: number | null = null;
    if (chg !== null && Number.isFinite(chg)) {
      // Scale daily % change gently (~1.5% normal move) into [-1, +1]
      const z = Math.max(-1, Math.min(1, chg / 1.5));
      const tr = p.aboveEma20 === true ? 1 : p.aboveEma20 === false ? -1 : z >= 0 ? 0.5 : -0.5;
      const raw = 0.6 * z + 0.4 * tr;
      component = Number((p.invertRiskOff ? -raw : raw).toFixed(2));
      wSum += p.weight;
      num += component * p.weight;
    }

    const arrow = component === null ? '·' : component > 0.15 ? '▲' : component < -0.15 ? '▼' : '■';
    detailParts.push(`${p.label}${arrow}`);
    enriched.push({
      id: p.id,
      label: p.label,
      price: p.price,
      chgPct: p.chgPct,
      component,
      invertRiskOff: p.invertRiskOff,
      weight: p.weight,
    });
  }

  if (wSum <= 0) {
    return { score: null, label: 'N/A', detail: detailParts.join(' '), proxies: enriched };
  }

  const rawScore = (num / wSum) * 100;
  const score = Number((cfg.snInvert ? -rawScore : rawScore).toFixed(0));
  const label: Suite5SentimentSummary['label'] =
    score >= cfg.snThr ? 'RISK-ON' : score <= -cfg.snThr ? 'RISK-OFF' : 'NEUTRAL';

  return {
    score,
    label,
    detail: detailParts.join(' '),
    proxies: enriched,
  };
}
