/**
 * Persist token usage / estimated spend for AI jobs.
 */

import { getDb } from '@/lib/firebase';
import { prepareForFirestore } from '@/lib/utils/firestore.utils';
import {
  isQuotaError,
  isFirestoreQuotaCoolingDown,
  markFirestoreQuotaExceeded
} from '@/lib/utils/firestore-quota';
import {
  emptyUsage,
  estimateCostUsd,
  type TokenUsage,
  type UsageEvent,
  type UsageOperation,
  addUsage
} from '@/lib/usage';

const MAX_MEMORY_EVENTS = 500;

type UsageGlobal = {
  __aiImageRenamerUsageEvents?: UsageEvent[];
};
const usageGlobal = globalThis as typeof globalThis & UsageGlobal;

const inMemoryEvents: UsageEvent[] =
  usageGlobal.__aiImageRenamerUsageEvents ?? [];
usageGlobal.__aiImageRenamerUsageEvents = inMemoryEvents;

function generateEventId(): string {
  return `usage_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

function pushMemory(event: UsageEvent): void {
  inMemoryEvents.unshift(event);
  if (inMemoryEvents.length > MAX_MEMORY_EVENTS) {
    inMemoryEvents.length = MAX_MEMORY_EVENTS;
  }
}

export async function recordUsageEvent(params: {
  projectId?: string;
  projectName?: string;
  jobId?: string;
  operation: UsageOperation;
  model?: string;
  label?: string;
  usage: TokenUsage;
}): Promise<UsageEvent> {
  const costUsd = estimateCostUsd(params.usage, params.model);
  const event: UsageEvent = {
    id: generateEventId(),
    projectId: params.projectId,
    projectName: params.projectName,
    jobId: params.jobId,
    operation: params.operation,
    model: params.model,
    label: params.label,
    usage: params.usage,
    costUsd,
    createdAt: new Date().toISOString()
  };

  pushMemory(event);

  if (!isFirestoreQuotaCoolingDown()) {
    const db = getDb();
    if (db) {
      try {
        await db.collection('usageEvents').doc(event.id).set(prepareForFirestore(event));
      } catch (e: any) {
        if (isQuotaError(e)) markFirestoreQuotaExceeded(e);
        else console.warn('Failed to persist usage event:', e?.message || e);
      }
    }
  }

  return event;
}

/** Roll up per-image usage into one job-level event. */
export async function recordJobUsage(params: {
  projectId: string;
  projectName: string;
  jobId: string;
  operation: UsageOperation;
  model?: string;
  usage: TokenUsage;
  label?: string;
}): Promise<UsageEvent> {
  return recordUsageEvent({
    ...params,
    label: params.label || `${params.operation} job`
  });
}

export interface UsageSummary {
  totalTokens: number;
  totalInput: number;
  totalOutput: number;
  totalThinking: number;
  totalCostUsd: number;
  byOperation: Record<
    string,
    { tokens: number; costUsd: number; events: number }
  >;
  eventCount: number;
}

export function summarizeEvents(events: UsageEvent[]): UsageSummary {
  const byOperation: UsageSummary['byOperation'] = {};
  let usage = emptyUsage();
  let totalCostUsd = 0;

  for (const e of events) {
    usage = addUsage(usage, e.usage);
    totalCostUsd += e.costUsd;
    const key = e.operation;
    if (!byOperation[key]) byOperation[key] = { tokens: 0, costUsd: 0, events: 0 };
    byOperation[key].tokens += e.usage.total;
    byOperation[key].costUsd += e.costUsd;
    byOperation[key].events += 1;
  }

  return {
    totalTokens: usage.total,
    totalInput: usage.input,
    totalOutput: usage.output,
    totalThinking: usage.thinking,
    totalCostUsd,
    byOperation,
    eventCount: events.length
  };
}

export async function listUsageEvents(params?: {
  projectId?: string;
  limit?: number;
}): Promise<UsageEvent[]> {
  const limit = params?.limit ?? 100;

  const memoryFiltered = (() => {
    let events = [...inMemoryEvents];
    if (params?.projectId) {
      events = events.filter((e) => e.projectId === params.projectId);
    }
    return events;
  })();

  if (isFirestoreQuotaCoolingDown()) {
    return memoryFiltered.slice(0, limit);
  }

  const db = getDb();
  if (!db) {
    return memoryFiltered.slice(0, limit);
  }

  try {
    let snap;
    if (params?.projectId) {
      snap = await db
        .collection('usageEvents')
        .where('projectId', '==', params.projectId)
        .orderBy('createdAt', 'desc')
        .limit(limit)
        .get();
    } else {
      snap = await db
        .collection('usageEvents')
        .orderBy('createdAt', 'desc')
        .limit(limit)
        .get();
    }
    const fromDb = snap.docs.map((d) => ({ id: d.id, ...d.data() } as UsageEvent));

    // Merge memory-first (newer), then db
    const seen = new Set(fromDb.map((e) => e.id));
    const merged = [
      ...inMemoryEvents.filter((e) => {
        if (params?.projectId && e.projectId !== params.projectId) return false;
        return !seen.has(e.id);
      }),
      ...fromDb
    ].sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );

    return merged.slice(0, limit);
  } catch (e: any) {
    if (isQuotaError(e)) markFirestoreQuotaExceeded(e);
    else console.warn('Failed to list usage events:', e?.message || e);
    let events = [...inMemoryEvents];
    if (params?.projectId) {
      events = events.filter((e) => e.projectId === params.projectId);
    }
    return events.slice(0, limit);
  }
}
