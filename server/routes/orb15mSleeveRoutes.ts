import express from 'express';
import { getApexDeskSnapshot } from '../services/apexDeskService.ts';
import {
  getOrb15mSleeveStatus,
  recalcOrbSleevePreview,
  runOrb15mSleeveTick,
  squareOffOrb15mSleeve,
  updateOrb15mSleeveConfig,
} from '../services/orb15m5StarSleeveService.ts';

export function createOrb15mSleeveRouter(): express.Router {
  const router = express.Router();

  router.get('/status', (_req, res) => {
    res.json({ ok: true, status: getOrb15mSleeveStatus() });
  });

  router.post('/config', (req, res) => {
    try {
      const status = updateOrb15mSleeveConfig(req.body ?? {});
      res.json({ ok: true, status });
    } catch (err) {
      res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'Invalid sleeve config' });
    }
  });

  router.post('/recalc-preview', (req, res) => {
    try {
      res.json(recalcOrbSleevePreview(req.body ?? {}));
    } catch (err) {
      res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'Preview recalculation failed' });
    }
  });

  router.post('/tick', (req, res) => {
    try {
      const desk = getApexDeskSnapshot({ status: 'ALL', limit: 1000 });
      const result = runOrb15mSleeveTick(desk.setups, {
        ignoreCutoff: Boolean(req.body?.ignoreCutoff),
      });
      res.json({ ok: true, result, status: getOrb15mSleeveStatus() });
    } catch (err) {
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : 'Sleeve tick failed' });
    }
  });

  router.post('/square-off', (_req, res) => {
    try {
      const out = squareOffOrb15mSleeve('MANUAL_SQUARE_OFF');
      res.json({ ok: true, ...out });
    } catch (err) {
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : 'Square off failed' });
    }
  });

  router.get('/export-csv', (_req, res) => {
    const st = getOrb15mSleeveStatus();
    const all = [...st.openPositions, ...st.closedPositions];
    const headers = [
      'Ticker', 'Side', 'Stars', 'Status', 'EntryDate', 'EntryTime', 'ExitTime',
      'EntryPx', 'CurrentPx', 'SL%', 'ActiveSL%', 'Targets', 'T1Hit', 'T2Hit', 'T3Hit',
      'RiskInr', 'Units', 'CurrentGainPct', 'PeakGainPct', 'RealizedPnlPct', 'ExitReason',
    ];
    const lines = [headers.join(',')];
    for (const p of all) {
      lines.push([
        p.ticker, p.side, p.stars, p.status, p.entryDateIst, p.entryTimeIst, p.exitTimeIst ?? '',
        p.entryOptionPrice, p.currentOptionPrice, p.slPct, p.activeSlPct,
        `"${p.targetsPct.join('/')}"`, p.t1Hit, p.t2Hit, p.t3Hit,
        p.riskBudgetInr, p.suggestedUnits, p.currentGainPct, p.peakGainPct,
        p.realizedPnlPct ?? '', `"${p.exitReason ?? ''}"`,
      ].join(','));
    }
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="orb_15m_5star_sleeve.csv"');
    res.send(lines.join('\r\n'));
  });

  return router;
}
