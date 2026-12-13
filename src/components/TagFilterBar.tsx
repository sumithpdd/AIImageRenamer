'use client';

import { useMemo, useState } from 'react';

export interface ProjectTagCount {
  name: string;
  count: number;
}

const CLEANUP_FACETS = [
  'to-delete',
  'product',
  'screenshot',
  'website-screenshot',
  'presentation',
  'ai-generated',
  'logo',
  'banner'
] as const;

interface TagFilterBarProps {
  tags: ProjectTagCount[];
  selectedTags: string[];
  onToggleTag: (tag: string) => void;
  onClear: () => void;
  selectedImageCount?: number;
  onBatchAddTag?: (tag: string) => void;
}

function cloudWeight(count: number, max: number): number {
  if (max <= 1) return 1;
  const t = Math.log(count + 1) / Math.log(max + 1);
  return 0.75 + t * 1.35;
}

export function TagFilterBar({
  tags,
  selectedTags,
  onToggleTag,
  onClear,
  selectedImageCount = 0,
  onBatchAddTag
}: TagFilterBarProps) {
  const [batchInput, setBatchInput] = useState('');
  const [cloudExpanded, setCloudExpanded] = useState(false);
  const selectedSet = useMemo(
    () => new Set(selectedTags.map(t => t.toLowerCase())),
    [selectedTags]
  );

  if (tags.length === 0 && selectedImageCount === 0) return null;

  const submitBatch = () => {
    const tag = batchInput.trim();
    if (!tag || !onBatchAddTag) return;
    onBatchAddTag(tag);
    setBatchInput('');
  };

  const facetButtons = CLEANUP_FACETS.map(name => {
    const match = tags.find(t => t.name.toLowerCase() === name);
    return { name, count: match?.count ?? 0 };
  });

  const cloudTags = tags.filter(
    t => !CLEANUP_FACETS.includes(t.name.toLowerCase() as (typeof CLEANUP_FACETS)[number])
  );
  const maxCount = cloudTags.reduce((m, t) => Math.max(m, t.count), 1);
  const visibleCloud = cloudExpanded ? cloudTags : cloudTags.slice(0, 48);
  const hiddenCount = Math.max(0, cloudTags.length - visibleCloud.length);
  const totalTaggedRefs = tags.reduce((sum, t) => sum + t.count, 0);

  return (
    <div className="tag-filter-bar">
      <div className="tag-filter-header">
        <span className="tag-filter-title">Cleanup filters</span>
        <div className="tag-filter-header-meta">
          <span className="tag-filter-summary" title="Unique tags · total tag references across images">
            {tags.length} tags · {totalTaggedRefs} refs
          </span>
          {selectedTags.length > 0 && (
            <button type="button" className="btn-ghost btn-sm" onClick={onClear}>
              Clear filters ({selectedTags.length})
            </button>
          )}
        </div>
      </div>

      <div className="tag-filter-chips tag-filter-facets">
        {facetButtons.map(({ name, count }) => {
          const active = selectedSet.has(name);
          const isDelete = name === 'to-delete';
          return (
            <button
              key={name}
              type="button"
              className={`tag-filter-chip facet ${active ? 'active' : ''} ${isDelete ? 'danger' : ''}`}
              onClick={() => onToggleTag(name)}
              title={
                count > 0
                  ? `${count} image${count === 1 ? '' : 's'} tagged “${name}”`
                  : `No images tagged “${name}” yet`
              }
            >
              {isDelete ? 'to-delete' : name}
              <span className="tag-filter-count" aria-label={`${count} references`}>
                {count}
              </span>
            </button>
          );
        })}
      </div>

      {cloudTags.length > 0 && (
        <div className="tag-cloud-section">
          <div className="tag-cloud-header">
            <span className="tag-filter-title">Tag cloud</span>
            <span className="tag-cloud-hint">Size reflects how many images use each tag</span>
          </div>
          <div className="tag-cloud">
            {visibleCloud.map(({ name, count }) => {
              const active = selectedSet.has(name.toLowerCase());
              const weight = cloudWeight(count, maxCount);
              return (
                <button
                  key={name}
                  type="button"
                  className={`tag-cloud-item ${active ? 'active' : ''}`}
                  style={{ fontSize: `${weight}rem` }}
                  onClick={() => onToggleTag(name)}
                  title={`${count} image${count === 1 ? '' : 's'} reference “${name}”`}
                >
                  <span className="tag-cloud-name">{name}</span>
                  <span className="tag-cloud-count">{count}</span>
                </button>
              );
            })}
          </div>
          {hiddenCount > 0 && (
            <button
              type="button"
              className="btn-ghost btn-sm tag-cloud-more"
              onClick={() => setCloudExpanded(true)}
            >
              Show {hiddenCount} more tags
            </button>
          )}
          {cloudExpanded && cloudTags.length > 48 && (
            <button
              type="button"
              className="btn-ghost btn-sm tag-cloud-more"
              onClick={() => setCloudExpanded(false)}
            >
              Show less
            </button>
          )}
        </div>
      )}

      {selectedImageCount > 0 && onBatchAddTag && (
        <div className="tag-batch-row">
          <span className="tag-batch-label">
            Tag {selectedImageCount} selected
          </span>
          <button
            type="button"
            className="btn-secondary btn-sm tag-to-delete-btn"
            onClick={() => onBatchAddTag('to-delete')}
            title="Mark selected images for deletion review"
          >
            Mark to-delete
          </button>
          <input
            type="text"
            value={batchInput}
            onChange={e => setBatchInput(e.target.value)}
            onKeyDown={e => e.key === 'Enter' && submitBatch()}
            placeholder="Custom tag…"
          />
          <button
            type="button"
            className="btn-secondary btn-sm"
            disabled={!batchInput.trim()}
            onClick={submitBatch}
          >
            Apply
          </button>
        </div>
      )}
    </div>
  );
}
