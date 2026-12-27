import { BRAND } from '../../shared/brand.ts';
import type http from 'node:http';
import {
  GoogleGenAI,
  Modality,
  type FunctionDeclaration,
  type LiveServerMessage,
  Type,
} from '@google/genai';
import { WebSocketServer, type WebSocket } from 'ws';
import type { MarketDataset } from '../../src/types/market.ts';
import {
  executeCopilotTool,
  formatCopilotApiError,
  type CopilotContext,
  type ToolExecutionAccumulator,
} from './deskCopilot.ts';

export const DESK_LIVE_VOICE_MODEL = 'gemini-4-live';

// Dedicated module-scope v1beta client for Live API (BidiGenerateContent requires v1beta; SDK 3.x defaults to v1).
let cachedLiveAi: GoogleGenAI | null | undefined;
function getModuleLiveAiClient(): GoogleGenAI | null {
  if (cachedLiveAi !== undefined) return cachedLiveAi;
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    cachedLiveAi = null;
    return null;
  }
  cachedLiveAi = new GoogleGenAI({
    apiKey,
    apiVersion: 'v1beta',
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
  return cachedLiveAi;
}

const LIVE_VOICE_TOOLS: FunctionDeclaration[] = [
  {
    name: 'get_market_pulse',
    description: 'Get live Nifty 50, India VIX, Nifty 500 breadth, top movers, and FII/DII flows.',
    parameters: { type: Type.OBJECT, properties: {} },
  },
  {
    name: 'get_stock_profile',
    description: 'Get live CMP, 1D/1M change, VGM grades, P/E, ROE, RSI, and 200-DMA status for an NSE stock.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        ticker: { type: Type.STRING, description: 'NSE ticker or company name.' },
      },
      required: ['ticker'],
    },
  },
  {
    name: 'get_altron_snapshot',
    description: 'Get live 15m Altron ORB range, Sniper Line stop-loss, 5-Star MTF alignment (15m/1H/4H/1D), and Entry/T1-T3.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        ticker: { type: Type.STRING, description: 'NSE stock ticker.' },
      },
      required: ['ticker'],
    },
  },
  {
    name: 'get_valuation_and_forensics',
    description: 'Get DCF fair value, upside %, Reverse-DCF growth, SOTP, and Beneish/Piotroski forensic flags.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        ticker: { type: Type.STRING, description: 'NSE stock ticker.' },
      },
      required: ['ticker'],
    },
  },
  {
    name: 'calculate_position_size',
    description: 'Calculate exact share quantity, Entry, Sniper Stop-Loss, and R:R for a trade.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        ticker: { type: Type.STRING, description: 'NSE stock ticker.' },
        capitalInr: { type: Type.NUMBER, description: 'Trading capital in INR (default 500000).' },
        riskPct: { type: Type.NUMBER, description: 'Percent capital risked per trade (default 1).' },
        side: { type: Type.STRING, description: 'LONG or SHORT.' },
      },
      required: ['ticker'],
    },
  },
  {
    name: 'get_sector_heatmap_and_rrg',
    description: 'Get live 12-sector NSE intraday heatmap leaders/laggards and RRG quadrants.',
    parameters: { type: Type.OBJECT, properties: {} },
  },
  {
    name: 'get_options_and_strategy_intel',
    description:
      'Get live F&O Option Chain analytics (Spot, ATM IV, PCR OI, Max Pain, 1-sigma range) for NIFTY, BANKNIFTY, or F&O stocks, or evaluate Strategy Lab models.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        mode: { type: Type.STRING, description: 'option_chain, strategy_eval, or strategy_list.' },
        symbol: { type: Type.STRING, description: 'Underlying symbol e.g. NIFTY, BANKNIFTY, RELIANCE.' },
        strategyQuery: { type: Type.STRING, description: 'Optional strategy name when mode is strategy_eval.' },
      },
    },
  },
  {
    name: 'get_technical_signals',
    description: 'Get live daily technical regime, EMA stack, Ichimoku, MACD, ADX, and BB Squeeze for an NSE stock.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        ticker: { type: Type.STRING, description: 'NSE stock ticker.' },
      },
      required: ['ticker'],
    },
  },
  {
    name: 'execute_workspace_command',
    description:
      `Immediately control the ${BRAND.name} UI: open a stock chart, open Altron 15m chart, inspect a stock, add tickers to watchlist, or navigate to a section.`,
    parameters: {
      type: Type.OBJECT,
      properties: {
        command: {
          type: Type.STRING,
          description:
            'One of: open_chart, open_altron, inspect_stock, open_research_studio, add_to_watchlist, navigate_section.',
        },
        ticker: { type: Type.STRING, description: 'NSE ticker.' },
        tickers: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
          description: 'Tickers to add to watchlist.',
        },
        section: {
          type: Type.STRING,
          description:
            'Target section: briefing, charts, screener, sectors, compare, studio, mutual-funds, flows, calendars, news-ai, commodities, portfolio, doc-vault, reg30-disclosures, options-opstra.',
        },
      },
      required: ['command'],
    },
  },
];

function safeSend(ws: WebSocket, payload: Record<string, unknown>): void {
  if (ws.readyState === ws.OPEN) {
    try {
      ws.send(JSON.stringify(payload));
    } catch {
      // ignore closed socket race
    }
  }
}

function buildLiveVoiceSystemInstruction(context: CopilotContext, dataset: MarketDataset): string {
  const ctxLines = [
    `Live NSE universe loaded: ${dataset.stocks.length} stocks (as of ${dataset.syncedAtIst || dataset.asOfDate}).`,
  ];
  if (context.activeSection) ctxLines.push(`User active screen: ${context.activeSection}.`);
  if (context.activeTicker) ctxLines.push(`Active ticker on screen: ${context.activeTicker}.`);
  if (context.watchlistName) ctxLines.push(`Active watchlist: ${context.watchlistName}.`);

  return (
    `You are Indus Equity Desk Live Voice Copilot — a sharp, concise institutional Indian equity desk analyst speaking directly with an active trader.\n` +
    `${ctxLines.join(' ')}\n` +
    `RULES:\n` +
    `1. Keep spoken answers crisp, natural, and under 35 seconds unless asked for detail. Say "Rupees" instead of symbols.\n` +
    `2. NEVER guess prices, VGM scores, Altron levels, or flows — always call the live desk tools first.\n` +
    `3. When the trader asks to open a chart, show Altron, switch screens, or add stocks to their watchlist, immediately call execute_workspace_command and confirm briefly.\n` +
    `4. Never give personalized SEBI buy/sell advice; frame outputs as objective desk data.`
  );
}

export function attachDeskCopilotLiveVoiceServer(params: {
  httpServer: http.Server;
  getDataset: () => Promise<MarketDataset>;
}): void {
  const { httpServer, getDataset } = params;
  const wss = new WebSocketServer({ noServer: true });

  httpServer.on('upgrade', (req, socket, head) => {
    const pathname = (req.url ?? '').split('?')[0];
    if (pathname !== '/ws/copilot-live') {
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit('connection', ws, req);
    });
  });

  wss.on('connection', (clientWs) => {
    let liveSession: Awaited<ReturnType<GoogleGenAI['live']['connect']>> | null = null;
    let sessionStarting = false;
    let closed = false;
    let activeContext: CopilotContext = {};

    const closeLiveSession = () => {
      closed = true;
      if (liveSession) {
        try {
          liveSession.close();
        } catch {
          // ignore
        }
        liveSession = null;
      }
    };

    const startLiveSession = async (context: CopilotContext, voiceNameInput?: string) => {
      if (sessionStarting || liveSession || closed) return;
      sessionStarting = true;
      activeContext = context ?? {};

      const liveAi = getModuleLiveAiClient();
      if (!liveAi) {
        safeSend(clientWs, {
          type: 'error',
          error: 'Live Voice requires GEMINI_API_KEY configured on the server.',
        });
        sessionStarting = false;
        return;
      }

      const allowedVoices = new Set(['Zephyr', 'Kore', 'Puck', 'Charon', 'Fenrir', 'Aoede']);
      const voiceName = voiceNameInput && allowedVoices.has(voiceNameInput) ? voiceNameInput : 'Zephyr';

      try {
        const dataset = await getDataset();
        if (closed) return;

        const session = await liveAi.live.connect({
          model: DESK_LIVE_VOICE_MODEL,
          config: {
            responseModalities: [Modality.AUDIO],
            inputAudioTranscription: {},
            outputAudioTranscription: {},
            speechConfig: {
              voiceConfig: { prebuiltVoiceConfig: { voiceName } },
            },
            tools: [{ functionDeclarations: LIVE_VOICE_TOOLS }],
            systemInstruction: buildLiveVoiceSystemInstruction(activeContext, dataset),
          },
          callbacks: {
            onopen: () => {
              safeSend(clientWs, {
                type: 'ready',
                model: DESK_LIVE_VOICE_MODEL,
                voiceName,
              });
            },
            onmessage: (message: LiveServerMessage) => {
              if (closed) return;

              const sc = message.serverContent;
              if (sc?.inputTranscription?.text) {
                safeSend(clientWs, {
                  type: 'input_transcript',
                  text: sc.inputTranscription.text,
                });
              }
              if (sc?.outputTranscription?.text) {
                safeSend(clientWs, {
                  type: 'output_transcript',
                  text: sc.outputTranscription.text,
                });
              }

              for (const part of sc?.modelTurn?.parts ?? []) {
                if (part.inlineData?.data) {
                  safeSend(clientWs, {
                    type: 'audio',
                    audio: part.inlineData.data,
                  });
                }
              }

              if (sc?.interrupted) {
                safeSend(clientWs, { type: 'interrupted' });
              }
              if (sc?.turnComplete) {
                safeSend(clientWs, { type: 'turn_complete' });
              }

              const calls = message.toolCall?.functionCalls ?? [];
              if (calls.length > 0 && liveSession) {
                void (async () => {
                  const latestDs = await getDataset();
                  const responses: Array<{ id?: string; name?: string; response: Record<string, unknown> }> = [];
                  for (const call of calls) {
                    const toolName = call.name ?? '';
                    const toolArgs = (call.args && typeof call.args === 'object' ? call.args : {}) as Record<
                      string,
                      unknown
                    >;
                    const acc: ToolExecutionAccumulator = {
                      traces: [],
                      inspectedTickers: [],
                      altronTickers: [],
                      comparedTickers: [],
                      cards: [],
                      touchedSectors: false,
                      touchedFlows: false,
                      touchedPortfolio: false,
                      touchedScreener: false,
                      touchedMarketPulse: false,
                      touchedMfNews: false,
                    };
                    try {
                      const result = await executeCopilotTool(
                        toolName,
                        toolArgs,
                        latestDs,
                        activeContext,
                        acc
                      );
                      const lastTrace = acc.traces[acc.traces.length - 1];
                      if (lastTrace) {
                        safeSend(clientWs, {
                          type: 'tool',
                          label: lastTrace.label,
                          summary: lastTrace.summary,
                        });
                      }
                      if (acc.immediateAction) {
                        safeSend(clientWs, {
                          type: 'action',
                          action: acc.immediateAction,
                        });
                      }
                      responses.push({
                        ...(call.id ? { id: call.id } : {}),
                        name: toolName,
                        response: result,
                      });
                    } catch (toolErr) {
                      responses.push({
                        ...(call.id ? { id: call.id } : {}),
                        name: toolName,
                        response: {
                          error: toolErr instanceof Error ? toolErr.message : 'Tool execution failed.',
                        },
                      });
                    }
                  }

                  if (!closed && liveSession && responses.length > 0) {
                    liveSession.sendToolResponse({
                      functionResponses: responses,
                    });
                  }
                })();
              }
            },
            onerror: (ev: ErrorEvent) => {
              safeSend(clientWs, {
                type: 'error',
                error: formatCopilotApiError(ev?.message || 'Live Voice session error.'),
              });
            },
            onclose: (ev: CloseEvent) => {
              if (!closed) {
                const reason = ev?.reason ? ` (${ev.reason})` : '';
                safeSend(clientWs, {
                  type: 'closed',
                  reason: `Live Voice session ended${reason}.`,
                });
              }
              liveSession = null;
            },
          },
        });

        if (closed) {
          session.close();
          return;
        }
        liveSession = session;
      } catch (err) {
        safeSend(clientWs, {
          type: 'error',
          error: formatCopilotApiError(err),
        });
      } finally {
        sessionStarting = false;
      }
    };

    clientWs.on('message', (raw) => {
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(raw.toString()) as Record<string, unknown>;
      } catch {
        return;
      }

      const kind = msg.type;
      if (kind === 'init') {
        const ctx = (msg.context && typeof msg.context === 'object' ? msg.context : {}) as CopilotContext;
        const voiceName = typeof msg.voiceName === 'string' ? msg.voiceName : 'Zephyr';
        void startLiveSession(ctx, voiceName);
        return;
      }

      if (kind === 'audio' && typeof msg.audio === 'string' && liveSession) {
        try {
          liveSession.sendRealtimeInput({
            audio: {
              data: msg.audio,
              mimeType: 'audio/pcm;rate=16000',
            },
          });
        } catch {
          // ignore if session closing
        }
        return;
      }

      if (kind === 'stop') {
        closeLiveSession();
        clientWs.close();
      }
    });

    clientWs.on('close', closeLiveSession);
    clientWs.on('error', closeLiveSession);
  });
}
