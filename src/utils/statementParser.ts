import * as XLSX from 'xlsx';
import type { PortfolioXrayReport } from './portfolioXrayEngine';

export interface ParsedStatementHolding {
  ticker: string;
  companyName?: string;
  isin?: string;
  quantity: number;
  avgCost: number;
  ltp?: number;
  buyDateIso?: string;
}

export interface StatementParseResult {
  holdings: ParsedStatementHolding[];
  detectedBroker: string;
  sheetName?: string;
  warnings: string[];
}

function cleanCell(v: unknown): string {
  return String(v ?? '').trim();
}

function parseNumeric(v: unknown): number {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  const s = cleanCell(v).replace(/[₹$,\s]/g, '');
  const n = Number(s);
  return Number.isFinite(n) ? n : 0;
}

function normalizeTicker(raw: string): string {
  return raw
    .trim()
    .toUpperCase()
    .replace(/^NSE:/, '')
    .replace(/^BSE:/, '')
    .replace(/-EQ$/, '')
    .replace(/\s+/g, '');
}

const SYMBOL_HEADERS = [
  'symbol',
  'trading symbol',
  'tradingsymbol',
  'instrument',
  'stock symbol',
  'scrip',
  'ticker',
  'stock name',
  'security name',
  'company name',
];

const QTY_HEADERS = [
  'quantity available',
  'qty',
  'quantity',
  'net qty',
  'free qty',
  'total qty',
  'shares',
  'balance',
];

const AVG_HEADERS = [
  'average price',
  'avg price',
  'avg. cost',
  'avg cost',
  'buy avg',
  'buy average',
  'average buy price',
  'cost price',
];

const LTP_HEADERS = [
  'previous closing price',
  'prev close',
  'ltp',
  'last price',
  'current price',
  'closing price',
  'cmp',
];

const ISIN_HEADERS = ['isin', 'isin code'];
const DATE_HEADERS = ['buy date', 'purchase date', 'trade date', 'date'];

function matchHeaderIndex(headers: string[], candidates: string[]): number {
  const lower = headers.map((h) => h.toLowerCase().replace(/[_-]+/g, ' ').trim());
  for (const cand of candidates) {
    const exact = lower.findIndex((h) => h === cand);
    if (exact !== -1) return exact;
  }
  for (const cand of candidates) {
    const partial = lower.findIndex((h) => h.includes(cand));
    if (partial !== -1) return partial;
  }
  return -1;
}

function parseMatrixRows(matrix: unknown[][]): {
  holdings: ParsedStatementHolding[];
  detectedBroker: string;
} {
  let headerRowIdx = -1;
  let symIdx = -1;
  let qtyIdx = -1;
  let avgIdx = -1;
  let ltpIdx = -1;
  let isinIdx = -1;
  let dateIdx = -1;

  const scanLimit = Math.min(matrix.length, 40);
  for (let r = 0; r < scanLimit; r++) {
    const row = Array.isArray(matrix[r]) ? matrix[r].map(cleanCell) : [];
    const sIdx = matchHeaderIndex(row, SYMBOL_HEADERS);
    const qIdx = matchHeaderIndex(row, QTY_HEADERS);
    if (sIdx !== -1 && qIdx !== -1) {
      headerRowIdx = r;
      symIdx = sIdx;
      qtyIdx = qIdx;
      avgIdx = matchHeaderIndex(row, AVG_HEADERS);
      ltpIdx = matchHeaderIndex(row, LTP_HEADERS);
      isinIdx = matchHeaderIndex(row, ISIN_HEADERS);
      dateIdx = matchHeaderIndex(row, DATE_HEADERS);
      break;
    }
  }

  if (headerRowIdx === -1) {
    return { holdings: [], detectedBroker: 'Unknown' };
  }

  const headerCells = (matrix[headerRowIdx] ?? []).map((h) => cleanCell(h).toLowerCase());
  const detectedBroker = headerCells.some((h) => h.includes('quantity available'))
    ? 'Zerodha Console'
    : headerCells.some((h) => h.includes('buy average'))
    ? 'Groww / Upstox'
    : 'Broker Statement';

  const holdings: ParsedStatementHolding[] = [];
  for (let r = headerRowIdx + 1; r < matrix.length; r++) {
    const row = matrix[r];
    if (!Array.isArray(row)) continue;
    const rawSym = cleanCell(row[symIdx]);
    if (!rawSym || /^(total|grand total|summary)/i.test(rawSym)) continue;

    const qty = parseNumeric(row[qtyIdx]);
    if (qty <= 0) continue;

    const ticker = normalizeTicker(rawSym);
    if (!ticker || ticker.length > 24) continue;

    const avgCost = avgIdx !== -1 ? parseNumeric(row[avgIdx]) : 0;
    const ltp = ltpIdx !== -1 ? parseNumeric(row[ltpIdx]) : undefined;
    const isin = isinIdx !== -1 ? cleanCell(row[isinIdx]) : undefined;
    const buyDateIso = dateIdx !== -1 ? cleanCell(row[dateIdx]) : undefined;

    holdings.push({
      ticker,
      companyName: rawSym,
      isin: isin || undefined,
      quantity: qty,
      avgCost: avgCost > 0 ? avgCost : ltp ?? 0,
      ltp: ltp && ltp > 0 ? ltp : undefined,
      buyDateIso: buyDateIso || undefined,
    });
  }

  return { holdings, detectedBroker };
}

export async function parseEquityStatementFile(file: File): Promise<StatementParseResult> {
  const buffer = await file.arrayBuffer();
  const workbook = XLSX.read(buffer, { type: 'array' });
  const warnings: string[] = [];

  for (const sheetName of workbook.SheetNames) {
    const sheet = workbook.Sheets[sheetName];
    if (!sheet) continue;
    const matrix = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: '' });
    const { holdings, detectedBroker } = parseMatrixRows(matrix);
    if (holdings.length > 0) {
      return { holdings, detectedBroker, sheetName, warnings };
    }
  }

  warnings.push(
    'Could not auto-detect Symbol and Quantity columns. Ensure the file has columns like Symbol / Instrument and Quantity / Qty.'
  );
  return { holdings: [], detectedBroker: 'Unrecognized', warnings };
}

export function parseEquityStatementText(text: string): StatementParseResult {
  const wb = XLSX.read(text, { type: 'string' });
  const sheetName = wb.SheetNames[0];
  const sheet = sheetName ? wb.Sheets[sheetName] : undefined;
  if (!sheet) {
    return { holdings: [], detectedBroker: 'Text Input', warnings: ['Empty statement text.'] };
  }
  const matrix = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: '' });
  const { holdings, detectedBroker } = parseMatrixRows(matrix);
  return {
    holdings,
    detectedBroker,
    sheetName,
    warnings: holdings.length === 0 ? ['No valid holding rows detected in pasted text.'] : [],
  };
}

export function exportXrayToXlsx(report: PortfolioXrayReport): void {
  const rows = report.rows.map((r) => ({
    Ticker: r.ticker,
    Company: r.companyName,
    Sector: r.sector,
    Qty: r.quantity,
    'Avg Cost (₹)': r.avgCost,
    'LTP (₹)': r.ltp,
    'Current Value (₹)': Math.round(r.currentValueInr),
    'Weight (%)': Number(r.weightPct.toFixed(2)),
    'Unrealized P&L (₹)': Math.round(r.unrealizedPnlInr),
    'P&L (%)': Number(r.unrealizedPnlPct.toFixed(2)),
    'VGM Score': r.vgmScore,
    'VGM Grade': r.vgmGrade,
    Value: r.valueScore,
    Growth: r.growthScore,
    Momentum: r.momentumScore,
    Stage: r.stage,
    Verdict: r.verdictLabel,
    'Trail SL (₹)': r.suggestedStopLoss ?? '',
    'Replacement Swap': r.swapCandidate ? `${r.swapCandidate.ticker} (VGM ${r.swapCandidate.vgmScore})` : '',
    Reasons: r.reasons.join(' | '),
  }));

  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.json_to_sheet(rows);
  XLSX.utils.book_append_sheet(wb, ws, 'Portfolio X-Ray');
  XLSX.writeFile(wb, `indus-portfolio-xray-${new Date().toISOString().slice(0, 10)}.xlsx`);
}

export const SAMPLE_STATEMENT_CSV = `Symbol,ISIN,Quantity Available,Average Price,Previous Closing Price,Buy Date
BEL,INE263A01024,450,242.50,318.40,2026-01-12
TVSMOTOR,INE494B01023,60,2180.00,2642.00,2025-12-20
TRENT,INE849A01020,25,5450.00,6890.00,2026-02-04
INDUSINDBK,INE095A01012,180,1240.00,985.00,2026-03-10
YESBANK,INE528G01035,1200,24.80,19.40,2026-04-15
HDFCBANK,INE040A01034,110,1620.00,1764.00,2025-12-18
`;
