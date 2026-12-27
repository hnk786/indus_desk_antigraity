export interface CrossPillarInput {
  technicalScore: number; // 0..100
  fundamentalScore: number; // 0..100
  macroScore: number; // 0..100
  globalScore: number; // 0..100 (map from -100..+100 before passing)
  technicalNote?: string;
  fundamentalNote?: string;
  macroNote?: string;
  globalNote?: string;
}

export interface CrossPillarSynthesisResult {
  deskIntelligenceScore: number; // 0..100 (Tech 30 + Funda 25 + Macro 25 + Global 20)
  verdict: 'STRONG_BULLISH' | 'CONSTRUCTIVE' | 'NEUTRAL' | 'CAUTIOUS' | 'DEFENSIVE';
  pillars: {
    technical: number; // out of 30
    fundamental: number; // out of 25
    macro: number; // out of 25
    global: number; // out of 20
  };
  thesis: string;
  topRisk: string;
}

export function synthesizeFourPillars(input: CrossPillarInput): CrossPillarSynthesisResult {
  const clamp = (n: number) => Math.max(0, Math.min(100, Number.isFinite(n) ? n : 50));
  const t = clamp(input.technicalScore);
  const f = clamp(input.fundamentalScore);
  const m = clamp(input.macroScore);
  const g = clamp(input.globalScore);

  const pillars = {
    technical: Math.round((t / 100) * 30),
    fundamental: Math.round((f / 100) * 25),
    macro: Math.round((m / 100) * 25),
    global: Math.round((g / 100) * 20),
  };
  const total = Math.max(0, Math.min(100, pillars.technical + pillars.fundamental + pillars.macro + pillars.global));

  const verdict: CrossPillarSynthesisResult['verdict'] =
    total >= 78 ? 'STRONG_BULLISH' : total >= 63 ? 'CONSTRUCTIVE' : total >= 46 ? 'NEUTRAL' : total >= 32 ? 'CAUTIOUS' : 'DEFENSIVE';

  const ranked = [
    { name: 'Technical', score: t, note: input.technicalNote || `Technical ${Math.round(t)}/100` },
    { name: 'Fundamental', score: f, note: input.fundamentalNote || `Fundamental ${Math.round(f)}/100` },
    { name: 'Macro', score: m, note: input.macroNote || `Macro ${Math.round(m)}/100` },
    { name: 'Global', score: g, note: input.globalNote || `Global ${Math.round(g)}/100` },
  ].sort((a, b) => b.score - a.score);

  return {
    deskIntelligenceScore: total,
    verdict,
    pillars,
    thesis: `Led by ${ranked[0].name} (${Math.round(ranked[0].score)}) & ${ranked[1].name} (${Math.round(ranked[1].score)}): ${ranked[0].note}.`,
    topRisk: `Weakest pillar is ${ranked[3].name} (${Math.round(ranked[3].score)}): ${ranked[3].note}.`,
  };
}
