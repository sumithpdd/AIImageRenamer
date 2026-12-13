'use client';

import { useCallback, useEffect, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';

interface TokenUsage {
  input: number;
  output: number;
  thinking: number;
  total: number;
}

interface UsageEvent {
  id: string;
  projectId?: string;
  projectName?: string;
  jobId?: string;
  operation: string;
  model?: string;
  label?: string;
  usage: TokenUsage;
  costUsd: number;
  createdAt: string;
}

interface UsageSummary {
  totalTokens: number;
  totalInput: number;
  totalOutput: number;
  totalThinking: number;
  totalCostUsd: number;
  byOperation: Record<string, { tokens: number; costUsd: number; events: number }>;
  eventCount: number;
}

interface UsageViewerProps {
  isOpen: boolean;
  onClose: () => void;
  projectId?: string;
  projectName?: string;
}

function fmtTokens(n: number): string {
  return Math.round(n || 0).toLocaleString('en-GB');
}

function fmtUsd(n: number): string {
  if (!n || n < 0.0001) return '$0.00';
  if (n < 0.01) return `$${n.toFixed(4)}`;
  return `$${n.toFixed(2)}`;
}

function formatOp(op: string): string {
  const map: Record<string, string> = {
    analyze: 'AI Analysis',
    rename: 'Apply AI Names',
    scan: 'Scan',
    organize: 'Organize',
    cleanup: 'Cleanup'
  };
  return map[op] || op;
}

export function UsageViewer({ isOpen, onClose, projectId, projectName }: UsageViewerProps) {
  const [scope, setScope] = useState<'project' | 'all'>('project');
  const [summary, setSummary] = useState<UsageSummary | null>(null);
  const [events, setEvents] = useState<UsageEvent[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({ limit: '100' });
      if (scope === 'project' && projectId) params.set('projectId', projectId);
      const res = await fetch(`/api/usage?${params}`);
      const data = await res.json();
      if (!data.success) throw new Error(data.error || 'Failed to load');
      setSummary(data.summary);
      setEvents(data.events || []);
    } catch (e: any) {
      setError(e?.message || 'Failed to load usage');
    } finally {
      setLoading(false);
    }
  }, [scope, projectId]);

  useEffect(() => {
    if (isOpen) load();
  }, [isOpen, load]);

  if (!isOpen) return null;

  return (
    <AnimatePresence>
      <motion.div
        className="job-viewer-overlay"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        onClick={onClose}
      >
        <motion.div
          className="job-viewer-container usage-viewer"
          initial={{ opacity: 0, y: 24, scale: 0.98 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 16 }}
          onClick={(e) => e.stopPropagation()}
        >
          <div className="job-viewer-header">
            <h2>Token usage & spend</h2>
            <button className="btn-ghost" onClick={onClose} aria-label="Close">
              ✕
            </button>
          </div>

          <div className="usage-toolbar">
            <div className="usage-scope">
              <button
                className={scope === 'project' ? 'active' : ''}
                onClick={() => setScope('project')}
                disabled={!projectId}
              >
                {projectName || 'This project'}
              </button>
              <button
                className={scope === 'all' ? 'active' : ''}
                onClick={() => setScope('all')}
              >
                All projects
              </button>
            </div>
            <button className="btn-secondary" onClick={load} disabled={loading}>
              {loading ? 'Loading…' : 'Refresh'}
            </button>
          </div>

          {error && <div className="usage-error">{error}</div>}

          {summary && (
            <div className="usage-summary-cards">
              <div className="usage-card">
                <span className="usage-card-label">Est. spend</span>
                <span className="usage-card-value">{fmtUsd(summary.totalCostUsd)}</span>
              </div>
              <div className="usage-card">
                <span className="usage-card-label">Total tokens</span>
                <span className="usage-card-value">{fmtTokens(summary.totalTokens)}</span>
              </div>
              <div className="usage-card">
                <span className="usage-card-label">Input / Output</span>
                <span className="usage-card-value small">
                  {fmtTokens(summary.totalInput)} / {fmtTokens(summary.totalOutput)}
                </span>
              </div>
              <div className="usage-card">
                <span className="usage-card-label">Events</span>
                <span className="usage-card-value">{summary.eventCount}</span>
              </div>
            </div>
          )}

          {summary && Object.keys(summary.byOperation).length > 0 && (
            <div className="usage-by-op">
              <h4>By operation</h4>
              <table className="usage-table">
                <thead>
                  <tr>
                    <th>Operation</th>
                    <th>Events</th>
                    <th>Tokens</th>
                    <th>Cost</th>
                  </tr>
                </thead>
                <tbody>
                  {Object.entries(summary.byOperation).map(([op, row]) => (
                    <tr key={op}>
                      <td>{formatOp(op)}</td>
                      <td>{row.events}</td>
                      <td>{fmtTokens(row.tokens)}</td>
                      <td>{fmtUsd(row.costUsd)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <div className="usage-history">
            <h4>History</h4>
            {loading && !events.length ? (
              <p className="usage-empty">Loading…</p>
            ) : events.length === 0 ? (
              <p className="usage-empty">
                No usage recorded yet. Run AI Analysis to start tracking Gemini tokens and cost.
                Scan and Apply AI Names show here at $0 (no LLM calls).
              </p>
            ) : (
              <div className="usage-event-list">
                {events.map((e) => (
                  <div key={e.id} className="usage-event">
                    <div className="usage-event-main">
                      <span className="usage-event-op">{formatOp(e.operation)}</span>
                      <span className="usage-event-label" title={e.label}>
                        {e.label || e.jobId || '—'}
                      </span>
                    </div>
                    <div className="usage-event-meta">
                      {e.projectName && scope === 'all' && (
                        <span className="usage-event-project">{e.projectName}</span>
                      )}
                      {e.model && <span className="usage-event-model">{e.model}</span>}
                      <span>
                        {e.usage.total > 0
                          ? `${fmtTokens(e.usage.total)} tok (in ${fmtTokens(e.usage.input)} · out ${fmtTokens(e.usage.output)})`
                          : '0 tokens'}
                      </span>
                      <span className="usage-event-cost">{fmtUsd(e.costUsd)}</span>
                      <span className="usage-event-time">
                        {new Date(e.createdAt).toLocaleString()}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <p className="usage-footnote">
            Cost is an estimate from Gemini list prices (override with GEMINI_PRICE_*_PER_M env vars).
            Image input tokens dominate analysis cost.
          </p>
        </motion.div>
      </motion.div>
    </AnimatePresence>
  );
}
