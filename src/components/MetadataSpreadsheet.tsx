'use client';

import { useEffect, useMemo, useState } from 'react';
import { motion } from 'framer-motion';
import { getImageUrl } from '@/lib/api';

export type SpreadsheetRow = {
  imageId: string;
  thumbPath: string;
  fileName: string;
  suggestedName: string;
  title: string;
  tags: string;
  category: string;
  subcategory: string;
  description: string;
};

type EditableKey = Exclude<keyof SpreadsheetRow, 'imageId' | 'thumbPath' | 'fileName'>;

const COLUMNS: { key: EditableKey | 'fileName'; label: string; width?: string; readonly?: boolean }[] = [
  { key: 'fileName', label: 'File', width: '160px', readonly: true },
  { key: 'suggestedName', label: 'Catalog name', width: '200px' },
  { key: 'title', label: 'Title', width: '180px' },
  { key: 'tags', label: 'Tags (comma-separated)', width: '260px' },
  { key: 'category', label: 'Category', width: '130px' },
  { key: 'subcategory', label: 'Subcategory', width: '130px' },
  { key: 'description', label: 'Description', width: '240px' }
];

function imageToRow(image: any): SpreadsheetRow {
  return {
    imageId: image.id,
    thumbPath: image.path,
    fileName: image.currentName || image.originalName || '',
    suggestedName: image.suggestedName || '',
    title: image.metadata?.title || '',
    tags: (image.metadata?.tags || []).join(', '),
    category: image.metadata?.category || '',
    subcategory: image.metadata?.subcategory || '',
    description: image.metadata?.description || image.aiDescription || ''
  };
}

function parseTags(raw: string): string[] {
  return raw
    .split(/[,;]+/)
    .map(t => t.trim())
    .filter(Boolean);
}

function rowsEqual(a: SpreadsheetRow, b: SpreadsheetRow): boolean {
  return (
    a.suggestedName === b.suggestedName &&
    a.title === b.title &&
    a.tags === b.tags &&
    a.category === b.category &&
    a.subcategory === b.subcategory &&
    a.description === b.description
  );
}

interface MetadataSpreadsheetProps {
  images: any[];
  onClose: () => void;
  onSave: (updates: Array<{
    imageId: string;
    suggestedName?: string;
    title?: string;
    description?: string;
    category?: string;
    subcategory?: string;
    tags?: string[];
  }>) => Promise<{ updated: number; failed: number } | null>;
}

export function MetadataSpreadsheet({ images, onClose, onSave }: MetadataSpreadsheetProps) {
  const initialRows = useMemo(() => images.map(imageToRow), [images]);
  const [rows, setRows] = useState<SpreadsheetRow[]>(initialRows);
  const [baseline, setBaseline] = useState<SpreadsheetRow[]>(initialRows);
  const [saving, setSaving] = useState(false);
  const [bulkTag, setBulkTag] = useState('');
  const [selectedRowIds, setSelectedRowIds] = useState<Set<string>>(new Set());
  const [status, setStatus] = useState<string | null>(null);

  useEffect(() => {
    const next = images.map(imageToRow);
    setRows(next);
    setBaseline(next);
    setSelectedRowIds(new Set());
    setStatus(null);
  }, [images]);

  const dirtyIds = useMemo(() => {
    const dirty = new Set<string>();
    for (let i = 0; i < rows.length; i++) {
      if (!rowsEqual(rows[i], baseline[i])) dirty.add(rows[i].imageId);
    }
    return dirty;
  }, [rows, baseline]);

  const updateCell = (imageId: string, key: EditableKey, value: string) => {
    setRows(prev =>
      prev.map(row => (row.imageId === imageId ? { ...row, [key]: value } : row))
    );
  };

  const toggleRow = (imageId: string) => {
    setSelectedRowIds(prev => {
      const next = new Set(prev);
      if (next.has(imageId)) next.delete(imageId);
      else next.add(imageId);
      return next;
    });
  };

  const toggleAllRows = () => {
    setSelectedRowIds(prev =>
      prev.size === rows.length ? new Set() : new Set(rows.map(r => r.imageId))
    );
  };

  const applyBulkTag = () => {
    const tag = bulkTag.trim();
    if (!tag) return;
    const targets = selectedRowIds.size > 0 ? selectedRowIds : new Set(rows.map(r => r.imageId));
    setRows(prev =>
      prev.map(row => {
        if (!targets.has(row.imageId)) return row;
        const existing = parseTags(row.tags);
        if (existing.some(t => t.toLowerCase() === tag.toLowerCase())) return row;
        return { ...row, tags: [...existing, tag].join(', ') };
      })
    );
    setStatus(`Added “${tag}” to ${targets.size} row${targets.size === 1 ? '' : 's'}`);
  };

  const fillDown = (key: EditableKey) => {
    if (rows.length < 2) return;
    const sourceIds = selectedRowIds.size > 0 ? Array.from(selectedRowIds) : [rows[0].imageId];
    const source = rows.find(r => r.imageId === sourceIds[0]);
    if (!source) return;
    const value = source[key];
    const targets =
      selectedRowIds.size > 1
        ? selectedRowIds
        : new Set(rows.slice(1).map(r => r.imageId));
    setRows(prev =>
      prev.map(row => (targets.has(row.imageId) ? { ...row, [key]: value } : row))
    );
    setStatus(`Filled “${key}” down to ${targets.size} row${targets.size === 1 ? '' : 's'}`);
  };

  const handleSave = async () => {
    const patches = rows
      .filter(row => dirtyIds.has(row.imageId))
      .map(row => ({
        imageId: row.imageId,
        suggestedName: row.suggestedName,
        title: row.title,
        description: row.description,
        category: row.category,
        subcategory: row.subcategory,
        tags: parseTags(row.tags)
      }));

    if (patches.length === 0) {
      setStatus('No changes to save');
      return;
    }

    setSaving(true);
    setStatus(`Saving ${patches.length} row${patches.length === 1 ? '' : 's'}…`);
    try {
      const result = await onSave(patches);
      if (!result) {
        setStatus('Save failed');
        return;
      }
      setBaseline(rows.map(r => ({ ...r })));
      setStatus(
        result.failed > 0
          ? `Saved ${result.updated}, ${result.failed} failed`
          : `Saved ${result.updated} row${result.updated === 1 ? '' : 's'}`
      );
    } finally {
      setSaving(false);
    }
  };

  const handleClose = () => {
    if (dirtyIds.size > 0 && !confirm(`Discard ${dirtyIds.size} unsaved change(s)?`)) {
      return;
    }
    onClose();
  };

  return (
    <motion.div
      className="modal-overlay spreadsheet-overlay"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      onClick={handleClose}
    >
      <motion.div
        className="spreadsheet-modal"
        initial={{ scale: 0.97, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        exit={{ scale: 0.97, opacity: 0 }}
        onClick={e => e.stopPropagation()}
      >
        <div className="spreadsheet-header">
          <div>
            <h2>Edit metadata</h2>
            <p className="spreadsheet-subtitle">
              {rows.length} image{rows.length === 1 ? '' : 's'}
              {dirtyIds.size > 0 ? ` · ${dirtyIds.size} unsaved` : ''}
              {selectedRowIds.size > 0 ? ` · ${selectedRowIds.size} rows selected` : ''}
            </p>
          </div>
          <div className="spreadsheet-header-actions">
            <button type="button" className="btn-ghost" onClick={handleClose} disabled={saving}>
              Close
            </button>
            <button
              type="button"
              className="btn-primary"
              onClick={handleSave}
              disabled={saving || dirtyIds.size === 0}
            >
              {saving ? 'Saving…' : `Save${dirtyIds.size ? ` (${dirtyIds.size})` : ''}`}
            </button>
          </div>
        </div>

        <div className="spreadsheet-toolbar">
          <div className="spreadsheet-bulk">
            <input
              type="text"
              value={bulkTag}
              onChange={e => setBulkTag(e.target.value)}
              onKeyDown={e => e.key === 'Enter' && applyBulkTag()}
              placeholder="Tag to add to selected rows… e.g. ai_devcamp_2026_logo"
            />
            <button
              type="button"
              className="btn-secondary btn-sm"
              onClick={applyBulkTag}
              disabled={!bulkTag.trim()}
            >
              Add tag {selectedRowIds.size > 0 ? `to ${selectedRowIds.size}` : 'to all'}
            </button>
          </div>
          <div className="spreadsheet-fill">
            <span className="spreadsheet-fill-label">Fill down</span>
            {(['suggestedName', 'title', 'tags', 'category'] as EditableKey[]).map(key => (
              <button
                key={key}
                type="button"
                className="btn-ghost btn-sm"
                onClick={() => fillDown(key)}
                title={`Copy ${key} from first selected (or first) row`}
              >
                {key === 'suggestedName' ? 'name' : key}
              </button>
            ))}
          </div>
          {status && <span className="spreadsheet-status">{status}</span>}
        </div>

        <div className="spreadsheet-scroll">
          <table className="spreadsheet-table">
            <thead>
              <tr>
                <th className="spreadsheet-check">
                  <input
                    type="checkbox"
                    checked={selectedRowIds.size === rows.length && rows.length > 0}
                    onChange={toggleAllRows}
                    aria-label="Select all rows"
                  />
                </th>
                <th className="spreadsheet-thumb-col">Img</th>
                {COLUMNS.map(col => (
                  <th key={col.key} style={{ minWidth: col.width }}>
                    {col.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map(row => {
                const dirty = dirtyIds.has(row.imageId);
                const selected = selectedRowIds.has(row.imageId);
                return (
                  <tr
                    key={row.imageId}
                    className={`${dirty ? 'dirty' : ''} ${selected ? 'row-selected' : ''}`}
                  >
                    <td className="spreadsheet-check">
                      <input
                        type="checkbox"
                        checked={selected}
                        onChange={() => toggleRow(row.imageId)}
                        aria-label={`Select ${row.fileName}`}
                      />
                    </td>
                    <td className="spreadsheet-thumb-col">
                      <img
                        src={getImageUrl(row.thumbPath)}
                        alt=""
                        className="spreadsheet-thumb"
                        loading="lazy"
                      />
                    </td>
                    {COLUMNS.map(col => {
                      if (col.readonly || col.key === 'fileName') {
                        return (
                          <td key={col.key} className="mono small spreadsheet-readonly" title={row.fileName}>
                            {row.fileName}
                          </td>
                        );
                      }
                      const key = col.key as EditableKey;
                      return (
                        <td key={col.key} className={dirty ? 'cell-dirty' : ''}>
                          <input
                            className="spreadsheet-input"
                            value={row[key]}
                            onChange={e => updateCell(row.imageId, key, e.target.value)}
                            spellCheck={key === 'title' || key === 'description'}
                          />
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <div className="spreadsheet-footer">
          <p>
            Tip: select logo rows, add a shared tag like <code>ai_devcamp_2026_logo</code>, edit catalog
            names, then Save. Tags accept commas or semicolons.
          </p>
        </div>
      </motion.div>
    </motion.div>
  );
}
