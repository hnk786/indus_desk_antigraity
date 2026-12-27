/**
 * Single source of truth for zero-quota deterministic Desk Copilot commands.
 * Shared between server (`deskCopilotExtensions.ts`) and client (`DeskCopilotDrawer.tsx`)
 * so Free/Quota-Saver caps never block 0-quota fast-path prompts.
 */
export function isLikelyZeroQuotaPrompt(rawText: string): boolean {
  const trimmed = rawText.trim();
  if (!trimmed) return false;
  return /^(?:\/(?:morning|gfs|options|tech|audit|compare|conviction|stage|readiness|themes|fno|scorecard|crossovers|golden|size|apex|journal|theta|iv|vrp|autopilot|warehouse)\b|morning\s+(?:desk\s+)?brief\b|09:30\s+orb\b|orb\s+ready\b|size\s+|position\s+size\s+|(?:open|show|load|launch|go\s+to|switch\s+to|navigate\s+to)\s+|add\s+.+\s+to\s+(?:my\s+)?watchlist\b|(?:cmp|price|quote|ltp|check\s+quote)\s+(?:of\s+|for\s+)?|option\s*chain\b|options\s+chain\b|pcr\s+|max\s*pain\b|technicals?\s+|tech\s+scan\s+|audit\s+(?:my\s+)?portfolio\b|compare\s+|scan\s+(?:my\s+)?(?:current\s+|active\s+)?watchlist\b|stage\s*2\s+leaders\b|high\s+conviction\s+setups\b|tier\s*1\s+conviction\b|early\s+stage\s*2\b|market\s+readiness\b|leading\s+themes\b|theme\s+breadth\b|exposure\s+playbook\b|fno\s+oi\s+buildup\b|intraday\s+scorecard\b|short\s+squeeze\s+scan\b|golden\s+cross\b|death\s+cross\b|supertrend\s+flips?\b|macd\s+cross(?:over)?s?\b|fresh\s+crossovers?\b|what\s+is\s+vrp\b|(?:best|top|live)\s+apex\b|edge\s+desk\b|quant\s+journal\b|theta\s+desk\b|iv\s+scanner\b|vrp\s+(?:scanner|leaders|curve)\b|auto[\s-]?pilot\s+(?:status|readiness)\b|ws\s+(?:recorder|warehouse)\b|warehouse\s+status\b|missing\s+option\s+data\b)/i.test(
    trimmed
  );
}
