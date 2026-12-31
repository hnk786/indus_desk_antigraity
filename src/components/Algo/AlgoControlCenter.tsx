import React, { useState } from 'react';
import { Activity, Database, ShieldAlert, Zap } from 'lucide-react';
import type { BrokerConfig } from '../Modals/BrokerIntegrationModal';
import { AlgoAutoPilotPanel } from '../Screener/AlgoAutoPilotPanel';
import { AlgoExecutionCockpit } from '../Portfolio/AlgoExecutionCockpit';
import { Orb15m5StarSleevePanel } from './Orb15m5StarSleevePanel';
import { MultiBrokerPoolPanel } from '../Broker/MultiBrokerPoolPanel';

interface AlgoControlCenterProps {
  brokerConfig?: BrokerConfig;
  onOpenBrokerModal?: () => void;
}

type HubTab = 'AUTOPILOT' | 'ORB_15M_5STAR' | 'DATA_POOL' | 'BROKER_LEGACY';

export const AlgoControlCenter: React.FC<AlgoControlCenterProps> = ({
  brokerConfig,
  onOpenBrokerModal,
}) => {
  const [hubTab, setHubTab] = useState<HubTab>('AUTOPILOT');

  return (
    <div className="space-y-3" data-testid="algo-control-center">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-nv-border bg-nv-surface px-3 py-2">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            data-testid="algo-hub-tab-autopilot"
            onClick={() => setHubTab('AUTOPILOT')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border text-xs font-semibold cursor-pointer ${
              hubTab === 'AUTOPILOT'
                ? 'bg-emerald-600/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/40'
                : 'bg-nv-canvas text-nv-ink-muted border-nv-border hover:text-nv-ink'
            }`}
          >
            <Activity className="w-3.5 h-3.5" />
            Auto-Pilot (Primary Engine)
          </button>
          <button
            type="button"
            data-testid="algo-hub-tab-orb-sleeve"
            onClick={() => setHubTab('ORB_15M_5STAR')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border text-xs font-semibold cursor-pointer ${
              hubTab === 'ORB_15M_5STAR'
                ? 'bg-cyan-600/15 text-cyan-700 dark:text-cyan-300 border-cyan-500/40'
                : 'bg-nv-canvas text-nv-ink-muted border-nv-border hover:text-nv-ink'
            }`}
          >
            <Zap className="w-3.5 h-3.5" />
            15m ORB 5★+ Sleeve
          </button>
          <button
            type="button"
            data-testid="algo-hub-tab-data-pool"
            onClick={() => setHubTab('DATA_POOL')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border text-xs font-semibold cursor-pointer ${
              hubTab === 'DATA_POOL'
                ? 'bg-amber-600/15 text-amber-800 dark:text-amber-300 border-amber-500/40'
                : 'bg-nv-canvas text-nv-ink-muted border-nv-border hover:text-nv-ink'
            }`}
          >
            <Database className="w-3.5 h-3.5" />
            Data Pool &amp; Backfill
          </button>
          <button
            type="button"
            data-testid="algo-hub-tab-broker-legacy"
            onClick={() => setHubTab('BROKER_LEGACY')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border text-xs font-semibold cursor-pointer ${
              hubTab === 'BROKER_LEGACY'
                ? 'bg-sky-600/15 text-sky-700 dark:text-sky-300 border-sky-500/40'
                : 'bg-nv-canvas text-nv-ink-muted border-nv-border hover:text-nv-ink'
            }`}
          >
            <ShieldAlert className="w-3.5 h-3.5" />
            Broker Ticket, Order Book &amp; Legacy Log
          </button>
        </div>
        <span className="text-[10.5px] font-mono text-nv-ink-muted">
          Single Paper Source: Auto-Pilot (Legacy hands-free daemon OFF)
        </span>
      </div>

      {hubTab === 'AUTOPILOT' ? (
        <AlgoAutoPilotPanel />
      ) : hubTab === 'ORB_15M_5STAR' ? (
        <Orb15m5StarSleevePanel />
      ) : hubTab === 'DATA_POOL' ? (
        <MultiBrokerPoolPanel />
      ) : (
        <div className="space-y-2.5">
          <div className="rounded-lg border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-800 dark:text-amber-200">
            <strong>Legacy Hands-Free Paper Daemon is OFF by default.</strong> Only <strong>Auto-Pilot</strong> creates new paper trades. Use this tab for manual broker order tickets, live Order Book, Panic Square-Off, OI Wall Check, and historical <code>managed_trades.json</code> inspection.
          </div>
          <AlgoExecutionCockpit
            brokerConfig={brokerConfig}
            onOpenBrokerModal={onOpenBrokerModal}
          />
        </div>
      )}
    </div>
  );
};
