import React, { useState } from 'react';
import type { User } from 'firebase/auth';
import { useSubscription } from '../../hooks/useSubscription';
import { useClientTracker, type DeviceLockState } from '../../hooks/useClientTracker';
import { useUiComplexity } from '../../hooks/useUiComplexity';
import { DeviceLockModal } from './DeviceLockModal';

interface TelemetryBridgeProps {
  activeSection: string;
  user: User | null;
  design: string;
  isDark: boolean;
  deskMode: string;
  brokerType: string;
  onSignOut: () => void;
}

export const TelemetryBridge: React.FC<TelemetryBridgeProps> = ({
  activeSection,
  user,
  design,
  isDark,
  deskMode,
  brokerType,
  onSignOut,
}) => {
  const { tier } = useSubscription();
  const { mode: uiMode } = useUiComplexity();
  const [deviceLock, setDeviceLock] = useState<DeviceLockState | null>(null);

  useClientTracker({
    activeSection,
    user,
    tier,
    uiMode,
    theme: design,
    colorScheme: isDark ? 'dark' : 'light',
    deskMode,
    brokerType,
    onDeviceLock: (lock) => setDeviceLock(lock),
  });

  return (
    <DeviceLockModal
      lock={deviceLock}
      onClaimed={() => setDeviceLock(null)}
      onSignOut={() => {
        setDeviceLock(null);
        onSignOut();
      }}
    />
  );
};
