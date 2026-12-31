import type { BrokerConfig, BrokerId } from '../components/Modals/BrokerIntegrationModal';

const BROKER_CONFIG_KEY = 'nv_broker_config_v1';
const BROKER_PROFILES_KEY = 'nv_broker_profiles_v1';

export function saveBrokerProfileEntry(cfg: BrokerConfig): void {
  try {
    localStorage.setItem(BROKER_CONFIG_KEY, JSON.stringify(cfg));
    const rawMap = localStorage.getItem(BROKER_PROFILES_KEY);
    const map: Partial<Record<BrokerId, BrokerConfig>> = rawMap ? JSON.parse(rawMap) : {};
    map[cfg.brokerId] = cfg;
    localStorage.setItem(BROKER_PROFILES_KEY, JSON.stringify(map));
  } catch {}
}

export function loadSavedBrokerProfile(brokerId: BrokerId): Partial<BrokerConfig> | null {
  try {
    const rawMap = localStorage.getItem(BROKER_PROFILES_KEY);
    if (rawMap) {
      const map = JSON.parse(rawMap) as Partial<Record<BrokerId, BrokerConfig>>;
      if (map[brokerId]) return map[brokerId]!;
    }
    const rawCur = localStorage.getItem(BROKER_CONFIG_KEY);
    if (rawCur) {
      const cur = JSON.parse(rawCur) as BrokerConfig;
      if (cur?.brokerId === brokerId) return cur;
    }
  } catch {}
  return null;
}

export function getActiveBrokerConfig(): Partial<BrokerConfig> | null {
  try {
    const raw = localStorage.getItem(BROKER_CONFIG_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as Partial<BrokerConfig>;
  } catch {
    return null;
  }
}

export function getAllSavedBrokerProfiles(): Array<{
  brokerId: 'UPSTOX' | 'FYERS' | 'FIVEPAISA';
  apiKey?: string;
  accessToken: string;
  clientId?: string;
}> {
  const out: Array<{
    brokerId: 'UPSTOX' | 'FYERS' | 'FIVEPAISA';
    apiKey?: string;
    accessToken: string;
    clientId?: string;
  }> = [];
  const seen = new Set<string>();
  const allowed = new Set(['UPSTOX', 'FYERS', 'FIVEPAISA']);
  try {
    const rawMap = localStorage.getItem(BROKER_PROFILES_KEY);
    if (rawMap) {
      const map = JSON.parse(rawMap) as Partial<Record<BrokerId, BrokerConfig>>;
      for (const id of ['UPSTOX', 'FYERS', 'FIVEPAISA'] as const) {
        const p = map[id];
        if (p?.accessToken?.trim()) {
          seen.add(id);
          out.push({
            brokerId: id,
            apiKey: p.apiKey?.trim() || undefined,
            accessToken: p.accessToken.trim(),
            clientId: p.clientId?.trim() || undefined,
          });
        }
      }
    }
    const rawCur = localStorage.getItem(BROKER_CONFIG_KEY);
    if (rawCur) {
      const cur = JSON.parse(rawCur) as BrokerConfig;
      if (cur?.brokerId && allowed.has(cur.brokerId) && cur.accessToken?.trim() && !seen.has(cur.brokerId)) {
        out.push({
          brokerId: cur.brokerId as 'UPSTOX' | 'FYERS' | 'FIVEPAISA',
          apiKey: cur.apiKey?.trim() || undefined,
          accessToken: cur.accessToken.trim(),
          clientId: cur.clientId?.trim() || undefined,
        });
      }
    }
  } catch {}
  return out;
}

export function buildBrokerRequestHeaders(): Record<string, string> {
  const headers: Record<string, string> = {};
  try {
    const cfg = getActiveBrokerConfig();
    if (cfg?.brokerId && (cfg.apiKey || cfg.accessToken || cfg.clientId)) {
      headers['x-broker-id'] = cfg.brokerId;
      headers['x-broker-key'] = cfg.apiKey || '';
      headers['x-broker-token'] = cfg.accessToken || cfg.apiSecret || '';
      headers['x-broker-client-id'] = cfg.clientId || '';
    }

    // Secondary historical/F&O data feed fallback (prioritizes Fyers -> Upstox -> 5paisa)
    const rawMap = localStorage.getItem(BROKER_PROFILES_KEY);
    if (rawMap) {
      const map = JSON.parse(rawMap) as Partial<Record<BrokerId, BrokerConfig>>;
      const priorityOrder: BrokerId[] = ['FYERS', 'UPSTOX', 'FIVEPAISA'];
      for (const id of priorityOrder) {
        if (id === cfg?.brokerId) continue;
        const p = map[id];
        if (p && (p.accessToken || p.apiKey)) {
          headers['x-data-broker-id'] = id;
          headers['x-data-broker-key'] = p.apiKey || '';
          headers['x-data-broker-token'] = p.accessToken || p.apiSecret || '';
          headers['x-data-broker-client-id'] = p.clientId || '';
          break;
        }
      }
    }
  } catch {}
  return headers;
}
