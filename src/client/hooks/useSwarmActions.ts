import { Dispatch, SetStateAction } from 'react';
import {
  AIProviderName,
  AnchorRegion,
  ExecutionMode,
  ReliefOrder,
  RequestedItem,
  ScenarioTriggerId,
  SwarmStateSnapshot,
} from '../../shared/types';

export type BannerState = { kind: 'info' | 'warning' | 'danger'; text: string } | null;

function extractErrorMessage(payload: unknown, fallback: string): string {
  if (!payload || typeof payload !== 'object') return fallback;
  const typed = payload as { error?: string; details?: Array<{ path: string; message: string }> };
  if (typed.details?.length) return `${typed.error}: ${typed.details.map((d) => d.message).join(', ')}`;
  return typed.error ?? fallback;
}

interface UseSwarmActionsDeps {
  snapshot: SwarmStateSnapshot | null;
  authHeaders: (extra?: Record<string, string>) => Record<string, string>;
  setBusy: Dispatch<SetStateAction<boolean>>;
  setBanner: Dispatch<SetStateAction<BannerState>>;
  setSnapshot: Dispatch<SetStateAction<SwarmStateSnapshot | null>>;
  setSelectedZoneId: Dispatch<SetStateAction<string>>;
  mirrorOrderToFirestore: (order: ReliefOrder) => void;
}

/**
 * Centralizes authenticated relief-operations API mutations with shared busy,
 * error banner, and Firestore-mirroring handling.
 */
export function useSwarmActions({
  snapshot: _snapshot,
  authHeaders,
  setBusy,
  setBanner,
  setSnapshot,
  setSelectedZoneId,
  mirrorOrderToFirestore,
}: UseSwarmActionsDeps) {
  const runApiAction = async <T extends Record<string, unknown>>(
    url: string,
    init: RequestInit,
    fallbackError: string,
    onSuccess: (result: T) => void
  ): Promise<T | null> => {
    setBusy(true);
    try {
      const response = await fetch(url, init);
      const result = (await response.json()) as T;
      if (!response.ok) {
        setBanner({ kind: 'danger', text: extractErrorMessage(result, fallbackError) });
        return null;
      }
      onSuccess(result);
      return result;
    } catch (error) {
      setBanner({
        kind: 'danger',
        text: error instanceof Error ? error.message : fallbackError,
      });
      return null;
    } finally {
      setBusy(false);
    }
  };

  const handleSubmitOrder = async (payload: {
    rawPrompt: string;
    targetZoneId?: string;
    headcount?: number;
    items?: RequestedItem[];
    executionMode?: ExecutionMode;
  }) => {
    await runApiAction<{ snapshot: SwarmStateSnapshot; order: ReliefOrder }>(
      '/api/orders',
      {
        method: 'POST',
        headers: authHeaders({
          'idempotency-key': `ui-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        }),
        body: JSON.stringify(payload),
      },
      'Order rejected by validation or RBAC guard',
      (result) => {
        setSnapshot(result.snapshot);
        if (result.order) {
          mirrorOrderToFirestore(result.order);
          if (result.order.targetZoneId && result.order.targetZoneId !== 'unspecified') {
            setSelectedZoneId(result.order.targetZoneId);
          }
          setBanner({
            kind:
              result.order.status === 'NEEDS_CLARIFICATION' || result.order.status === 'PENDING_APPROVAL'
                ? 'warning'
                : 'info',
            text: `Order ${result.order.id}: ${result.order.status.replaceAll('_', ' ')} · ${result.order.aiProviderUsed}`,
          });
        }
      }
    );
  };

  const handleOrderLifecycle = async (orderId: string, action: 'approve' | 'reject' | 'cancel') => {
    await runApiAction<{ snapshot: SwarmStateSnapshot; order: ReliefOrder }>(
      `/api/orders/${encodeURIComponent(orderId)}/${action}`,
      { method: 'POST', headers: authHeaders(), body: JSON.stringify({}) },
      `Could not ${action} order`,
      (result) => {
        setSnapshot(result.snapshot);
        if (result.order) mirrorOrderToFirestore(result.order);
        setBanner({
          kind: action === 'approve' ? 'info' : 'warning',
          text: `Order ${orderId} -> ${result.order.status.replaceAll('_', ' ')}.`,
        });
      }
    );
  };

  const handleRunStory = async (storyId: string) => {
    await runApiAction<{ snapshot: SwarmStateSnapshot; order: ReliefOrder }>(
      `/api/stories/${encodeURIComponent(storyId)}/run`,
      { method: 'POST', headers: authHeaders() },
      'Story execution failed',
      (result) => {
        setSnapshot(result.snapshot);
        if (result.order) {
          mirrorOrderToFirestore(result.order);
          if (result.order.targetZoneId && result.order.targetZoneId !== 'unspecified') {
            setSelectedZoneId(result.order.targetZoneId);
          }
          setBanner({
            kind: result.order.status === 'NEEDS_CLARIFICATION' ? 'warning' : 'info',
            text: `Story complete · ${result.order.status} · ${result.order.routes.length} route(s)`,
          });
        }
      }
    );
  };

  const handleInjectScenario = async (scenarioId: ScenarioTriggerId) => {
    await runApiAction<{ snapshot: SwarmStateSnapshot; description: string }>(
      '/api/scenarios/inject',
      { method: 'POST', headers: authHeaders(), body: JSON.stringify({ scenarioId }) },
      'Hazard simulation failed',
      (result) => {
        setSnapshot(result.snapshot);
        setBanner({ kind: scenarioId === 'reset' ? 'info' : 'warning', text: result.description });
      }
    );
  };

  const handleAdvanceTick = async () => {
    await runApiAction<{ snapshot: SwarmStateSnapshot }>(
      '/api/simulation/tick',
      { method: 'POST', headers: authHeaders(), body: JSON.stringify({ minutesStep: 10 }) },
      'Fleet simulation could not advance',
      (result) => {
        setSnapshot(result.snapshot);
        setBanner({ kind: 'info', text: `Fleet simulation advanced 10 minutes · tick ${result.snapshot.tickCount}.` });
      }
    );
  };

  const handleSyncWeather = async () => {
    await runApiAction<{ snapshot: SwarmStateSnapshot; source: string; liveCount: number }>(
      '/api/simulation/weather-sync',
      { method: 'POST', headers: authHeaders() },
      'Weather sync failed',
      (result) => {
        setSnapshot(result.snapshot);
        setBanner({
          kind: 'info',
          text:
            result.source === 'open-meteo'
              ? `Live Open-Meteo weather synced for ${result.liveCount} zones.`
              : 'Using simulated monsoon weather; live weather is unavailable.',
        });
      }
    );
  };

  const handleAnchorLocation = async (
    lat: number,
    lng: number,
    regionName: string,
    mode: AnchorRegion['mode']
  ) => {
    await runApiAction<{ snapshot: SwarmStateSnapshot; source: string }>(
      '/api/location/anchor',
      { method: 'POST', headers: authHeaders(), body: JSON.stringify({ lat, lng, regionName, mode }) },
      'Could not update the active sector',
      (result) => {
        setSnapshot(result.snapshot);
        setBanner({ kind: 'info', text: `Active sector set to ${regionName} · weather ${result.source}.` });
      }
    );
  };

  const handleTestRotation = async (skip: Array<Exclude<AIProviderName, 'deterministic'>>) => {
    const result = await runApiAction<{
      providerUsed: AIProviderName;
      rotationTrace?: string[];
      providers: SwarmStateSnapshot['providers'];
    }>(
      '/api/providers/test-rotation',
      { method: 'POST', headers: authHeaders(), body: JSON.stringify({ simulateSkipProviders: skip }) },
      'Provider check failed',
      (data) => {
        setSnapshot((prev) => (prev ? { ...prev, providers: data.providers } : prev));
      }
    );
    if (!result) {
      return { providerUsed: 'deterministic' as AIProviderName, rotationTrace: ['Provider check failed'] };
    }
    return {
      providerUsed: result.providerUsed,
      rotationTrace: result.rotationTrace ?? [],
    };
  };

  return {
    handleSubmitOrder,
    handleOrderLifecycle,
    handleRunStory,
    handleInjectScenario,
    handleAdvanceTick,
    handleSyncWeather,
    handleAnchorLocation,
    handleTestRotation,
  };
}
