import type { StockRecord } from '../types/market';

function esc(val: unknown): string {
  return String(val ?? '—')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function fmtNum(val: number | null | undefined, digits = 2, suffix = ''): string {
  if (typeof val !== 'number' || !Number.isFinite(val)) return '—';
  return `${val.toFixed(digits)}${suffix}`;
}

function fmtCr(val: number | null | undefined): string {
  if (typeof val !== 'number' || !Number.isFinite(val)) return '—';
  if (Math.abs(val) >= 100000) return `₹${(val / 100000).toFixed(2)}L Cr`;
  return `₹${Math.round(val).toLocaleString('en-IN')} Cr`;
}

export function openPrintableTearsheet(stock: StockRecord): void {
  const sf = stock.statementFundamentals;
  const forensic = stock.forensicProfile;
  const generatedIst = new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' });
  const basisLabel = sf ? `${sf.annualPeriodsCount}Y / ${sf.quarterlyPeriodsCount}Q AUDITED STATEMENTS` : 'ESTIMATED / PARTIAL LIVE FEED';

  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>${esc(stock.ticker)} — Indus Equity Desk Tearsheet</title>
  <style>
    * { box-sizing: border-box; }
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; color: #131722; margin: 0; padding: 28px; background: #fff; font-size: 12px; line-height: 1.45; }
    .hdr { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #131722; padding-bottom: 12px; margin-bottom: 16px; }
    .title { font-size: 22px; font-weight: 800; letter-spacing: -0.02em; margin: 0; }
    .sub { color: #5b616e; font-size: 12px; margin-top: 2px; }
    .badge { display: inline-block; padding: 2px 8px; border: 1px solid #cbd5e1; border-radius: 4px; font-size: 10px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.04em; background: #f8fafc; }
    .price-box { text-align: right; }
    .price { font-size: 22px; font-weight: 800; font-variant-numeric: tabular-nums; }
    .grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px; margin-bottom: 16px; }
    .card { border: 1px solid #e2e8f0; border-radius: 6px; padding: 9px 11px; background: #f8fafc; }
    .k { font-size: 10px; color: #64748b; text-transform: uppercase; letter-spacing: 0.04em; }
    .v { font-size: 14px; font-weight: 700; margin-top: 2px; font-variant-numeric: tabular-nums; }
    h2 { font-size: 12px; text-transform: uppercase; letter-spacing: 0.05em; border-bottom: 1px solid #e2e8f0; padding-bottom: 4px; margin: 16px 0 8px; color: #1e293b; }
    table { width: 100%; border-collapse: collapse; margin-bottom: 12px; }
    td, th { text-align: left; padding: 5px 8px; border-bottom: 1px solid #e2e8f0; font-variant-numeric: tabular-nums; }
    th { font-size: 10px; text-transform: uppercase; color: #64748b; background: #f8fafc; }
    .disc { margin-top: 20px; padding-top: 10px; border-top: 1px solid #cbd5e1; font-size: 10px; color: #64748b; }
    @media print { body { padding: 14px; } .no-print { display: none; } }
  </style>
</head>
<body>
  <div class="no-print" style="margin-bottom:14px; text-align:right;">
    <button onclick="window.print()" style="padding:6px 14px; font-weight:600; background:#2962ff; color:#fff; border:none; border-radius:4px; cursor:pointer;">Print / Save as PDF</button>
  </div>
  <div class="hdr">
    <div>
      <h1 class="title">${esc(stock.ticker)} — ${esc(stock.name)}</h1>
      <div class="sub">${esc(stock.sector)} · ${esc(stock.industry)} · Generated ${esc(generatedIst)} IST</div>
      <div style="margin-top:6px;"><span class="badge">${esc(basisLabel)}</span></div>
    </div>
    <div class="price-box">
      <div class="price">₹${fmtNum(stock.cmp, 2)}</div>
      <div class="sub">1D: ${fmtNum(stock.change1dPct, 2, '%')} · MCap: ${fmtCr(stock.marketCapCr)}</div>
    </div>
  </div>

  <div class="grid">
    <div class="card"><div class="k">VGM Composite</div><div class="v">${esc(stock.vgmGrade)} (${fmtNum(stock.vgmScore, 1)})</div></div>
    <div class="card"><div class="k">V / G / M Grades</div><div class="v">${esc(stock.vGrade)} / ${esc(stock.gGrade)} / ${esc(stock.mGrade)}</div></div>
    <div class="card"><div class="k">P/E · P/B · EV/EBITDA</div><div class="v">${fmtNum(stock.trailingPe, 1)}x · ${fmtNum(stock.pbRatio, 1)}x · ${fmtNum(stock.evEbitda, 1)}x</div></div>
    <div class="card"><div class="k">ROE · ROCE · OPM</div><div class="v">${fmtNum(stock.roePct, 1, '%')} · ${fmtNum(stock.rocePct, 1, '%')} · ${fmtNum(stock.opmPct, 1, '%')}</div></div>
  </div>

  ${
    sf
      ? `<h2>TTM &amp; Quarterly Statement Pulse</h2>
      <table>
        <thead><tr><th>TTM Revenue</th><th>TTM EBITDA</th><th>TTM PAT</th><th>TTM FCF</th><th>Net Debt</th><th>Qtr Rev YoY</th><th>Qtr PAT YoY</th></tr></thead>
        <tbody><tr>
          <td>${fmtCr(sf.ttmRevenueCr)}</td>
          <td>${fmtCr(sf.ttmEbitdaCr)}</td>
          <td>${fmtCr(sf.ttmPatCr)}</td>
          <td>${fmtCr(sf.ttmFcfCr)}</td>
          <td>${fmtCr(sf.netDebtCr)}</td>
          <td>${fmtNum(sf.quarterlyRevYoYPct, 1, '%')}</td>
          <td>${fmtNum(sf.quarterlyPatYoYPct, 1, '%')}</td>
        </tr></tbody>
      </table>`
      : ''
  }

  <h2>Quality, Growth &amp; Technical Positioning</h2>
  <table>
    <tbody>
      <tr><th>52W Range</th><td>₹${fmtNum(stock.low52w, 2)} – ₹${fmtNum(stock.high52w, 2)}</td><th>50 / 200 DMA</th><td>₹${fmtNum(stock.dma50, 2)} / ₹${fmtNum(stock.dma200, 2)}</td></tr>
      <tr><th>3Y Rev / PAT CAGR</th><td>${fmtNum(stock.revenueCagr3yPct, 1, '%')} / ${fmtNum(stock.patCagr3yPct, 1, '%')}</td><th>Delivery %</th><td>${fmtNum(stock.deliveryPct, 1, '%')}</td></tr>
      <tr><th>Promoter / Pledge</th><td>${fmtNum(stock.promoterHoldingPct, 1, '%')} / ${fmtNum(stock.promoterPledgePct, 1, '%')}</td><th>FII / DII</th><td>${fmtNum(stock.fiiHoldingPct, 1, '%')} / ${fmtNum(stock.diiHoldingPct, 1, '%')}</td></tr>
      <tr><th>Forensic Status</th><td>${esc(forensic?.isEstimatedFallback ? 'ESTIMATED FALLBACK' : stock.forensics?.beneishFlag ?? '—')}</td><th>Piotroski / Beneish</th><td>${esc(stock.forensics?.piotroskiScore ?? '—')}/9 · ${fmtNum(stock.forensics?.beneishMScore, 2)}</td></tr>
    </tbody>
  </table>

  ${
    stock.thesisSummary
      ? `<h2>Desk Summary</h2><p style="margin:0;">${esc(stock.thesisSummary)}</p>`
      : ''
  }

  <div class="disc">
    <strong>Educational &amp; Research Use Only:</strong> Indus Equity Desk tearsheets are informational snapshots and do not constitute SEBI-registered investment advice or a solicitation to buy or sell securities. Metrics marked <em>ESTIMATED FALLBACK</em> or derived from sector heuristics should be verified against official NSE/BSE annual &amp; quarterly filings.
  </div>
</body>
</html>`;

  const w = window.open('', '_blank', 'width=900,height=740');
  if (!w) return;
  w.document.open();
  w.document.write(html);
  w.document.close();
}
