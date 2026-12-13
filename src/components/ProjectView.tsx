'use client';

import { useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { ImageCard } from './ImageCard';
import { TagFilterBar, ProjectTagCount } from './TagFilterBar';
import { getImageUrl } from '@/lib/api';

export type ImageSortKey = 'name' | 'date' | 'size' | 'path' | 'status';
export type ImageSortDir = 'asc' | 'desc';

interface ProjectViewProps {
  project: any;
  images: any[];
  stats: { total: number; new: number; analyzed: number; renamed: number; duplicates: number; pending: number };
  filter: string;
  setFilter: (filter: string) => void;
  search: string;
  setSearch: (value: string) => void;
  sortKey: ImageSortKey;
  sortDir: ImageSortDir;
  onSortChange: (key: ImageSortKey) => void;
  onToggleSortDir: () => void;
  selectedTags: string[];
  projectTags: ProjectTagCount[];
  onToggleTagFilter: (tag: string) => void;
  onClearTagFilters: () => void;
  onBatchAddTag: (tag: string) => void;
  selectedImages: Set<string>;
  loading: boolean;
  isBusy?: boolean;
  isActionPending?: (action: string) => boolean;
  onScan: () => void;
  onRescan: () => void;
  onAnalyzeSelected: () => void;
  onAnalyzeAll: () => void;
  onRenameWithAI: () => void;
  onCleanPatterns: () => void;
  onRemoveDuplicates: () => void;
  onOrganizeFolders: () => void;
  onEditSpreadsheet: () => void;
  onToggleSelect: (imageId: string) => void;
  onSelectAll: () => void;
  onPreview: (image: any) => void;
  onRename: (image: any, newName: string) => void;
  onDelete: (image: any) => void;
  onRevealInFolder: (image: any) => void;
}

export function ProjectView({ 
  project, 
  images, 
  stats, 
  filter, 
  setFilter,
  search,
  setSearch,
  sortKey,
  sortDir,
  onSortChange,
  onToggleSortDir,
  selectedTags,
  projectTags,
  onToggleTagFilter,
  onClearTagFilters,
  onBatchAddTag,
  selectedImages, 
  loading,
  isBusy = false,
  isActionPending,
  onScan, 
  onRescan,
  onAnalyzeSelected, 
  onAnalyzeAll, 
  onRenameWithAI, 
  onCleanPatterns,
  onRemoveDuplicates,
  onOrganizeFolders,
  onEditSpreadsheet,
  onToggleSelect, 
  onSelectAll, 
  onPreview, 
  onRename, 
  onDelete,
  onRevealInFolder
}: ProjectViewProps) {
  const [viewMode, setViewMode] = useState<'grid' | 'table'>('grid');
  const hasAnyImages = stats.total > 0 || images.length > 0;

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
    >
      <div className="project-controls">
        <ControlRow 
          projectId={project?.id}
          folderPath={project?.folderPath}
          loading={loading}
          isBusy={isBusy}
          onScan={onScan}
          onRescan={onRescan}
        />

        {hasAnyImages && (
          <>
            <StatsBar stats={stats} />
            <ActionBar
              filter={filter}
              setFilter={setFilter}
              search={search}
              setSearch={setSearch}
              sortKey={sortKey}
              sortDir={sortDir}
              onSortChange={onSortChange}
              onToggleSortDir={onToggleSortDir}
              viewMode={viewMode}
              setViewMode={setViewMode}
              selectedImages={selectedImages}
              imageCount={images.length}
              isActionPending={isActionPending}
              onSelectAll={onSelectAll}
              onCleanPatterns={onCleanPatterns}
              onRemoveDuplicates={onRemoveDuplicates}
              onOrganizeFolders={onOrganizeFolders}
              onEditSpreadsheet={onEditSpreadsheet}
              onAnalyzeSelected={onAnalyzeSelected}
              onAnalyzeAll={onAnalyzeAll}
              onRenameWithAI={onRenameWithAI}
            />
            <TagFilterBar
              tags={projectTags}
              selectedTags={selectedTags}
              onToggleTag={onToggleTagFilter}
              onClear={onClearTagFilters}
              selectedImageCount={selectedImages.size}
              onBatchAddTag={onBatchAddTag}
            />
          </>
        )}
      </div>

      {images.length === 0 && !loading && (
        stats.total > 0
          ? <EmptyFiltered onClearTags={onClearTagFilters} hasTagFilters={selectedTags.length > 0} />
          : <EmptyImages />
      )}

      {viewMode === 'grid' ? (
        <div className="image-grid">
          <AnimatePresence mode="popLayout">
            {images.map((image, index) => (
              <ImageCard
                key={image.id}
                image={image}
                index={index}
                selected={selectedImages.has(image.id)}
                onToggleSelect={() => onToggleSelect(image.id)}
                onPreview={() => onPreview(image)}
                onRename={(newName) => onRename(image, newName)}
                onDelete={() => onDelete(image)}
                onRevealInFolder={() => onRevealInFolder(image)}
                onTagClick={onToggleTagFilter}
              />
            ))}
          </AnimatePresence>
        </div>
      ) : (
        <div className="image-table-wrapper">
          <table className="image-table">
            <thead>
              <tr>
                <th>Thumbnail</th>
                <th>Filename</th>
                <th>Title</th>
                <th>Description</th>
                <th>Tags</th>
                <th>Status</th>
                <th>Renamed</th>
              </tr>
            </thead>
            <tbody>
              {images.map((image) => (
                <tr key={image.id} onClick={() => onPreview(image)}>
                  <td>
                    <img
                      src={getImageUrl(image.path)}
                      alt={image.currentName}
                      className="image-table-thumb"
                    />
                  </td>
                  <td className="mono small">{image.currentName}</td>
                  <td>{image.metadata?.title || ''}</td>
                  <td className="image-table-description">
                    {image.metadata?.description || image.aiDescription || ''}
                  </td>
                  <td>
                    <div className="table-tags">
                      {(image.metadata?.tags || []).map((tag: string) => (
                        <button
                          key={tag}
                          type="button"
                          className="tag card-tag"
                          onClick={(e) => {
                            e.stopPropagation();
                            onToggleTagFilter(tag);
                          }}
                        >
                          {tag}
                        </button>
                      ))}
                    </div>
                  </td>
                  <td>{image.status}</td>
                  <td>{image.renamed ? 'Yes' : 'No'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </motion.div>
  );
}

function ControlRow({ projectId, folderPath, loading, isBusy, onScan, onRescan }: { projectId: string; folderPath: string; loading: boolean; isBusy: boolean; onScan: () => void; onRescan: () => void }) {
  const scanDisabled = loading || isBusy;
  return (
    <div className="control-row">
      <div className="folder-display">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z" />
        </svg>
        <span className="mono">{folderPath}</span>
        <span className="folder-hint">recursive</span>
      </div>
      <div style={{ display: 'flex', gap: '8px' }}>
        <button className="btn-secondary" onClick={onScan} disabled={scanDisabled}>
          {scanDisabled ? <span className="spinner" /> : 'Scan Folder'}
        </button>
        <button className="btn-secondary" onClick={onRescan} disabled={scanDisabled} title="Only add newly detected files since the last scan">
          {scanDisabled ? <span className="spinner" /> : 'Rescan Folder'}
        </button>
        {projectId && (
          <a
            className="btn-secondary"
            href={`/api/projects/${projectId}/download-zip`}
            title="Download all project images as a ZIP file"
          >
            ⬇️ Download ZIP
          </a>
        )}
      </div>
    </div>
  );
}

function StatsBar({ stats }: { stats: { total: number; new: number; analyzed: number; renamed: number; duplicates: number; pending: number } }) {
  return (
    <div className="stats-bar">
      <StatItem value={stats.total} label="Total" />
      <StatItem value={stats.new} label="New" className="new" />
      <StatItem value={stats.analyzed} label="Analyzed" className="analyzed" />
      <StatItem value={stats.renamed} label="Renamed" className="renamed" />
      <StatItem value={stats.duplicates} label="Duplicates" className="duplicates" />
      <StatItem value={stats.pending} label="Pending" className="pending" />
    </div>
  );
}

function StatItem({ value, label, className = '' }: { value: number; label: string; className?: string }) {
  return (
    <div className="stat-item">
      <span className={`stat-value ${className}`}>{value}</span>
      <span className="stat-label">{label}</span>
    </div>
  );
}

interface ActionBarProps {
  filter: string;
  setFilter: (filter: string) => void;
  search: string;
  setSearch: (value: string) => void;
  sortKey: ImageSortKey;
  sortDir: ImageSortDir;
  onSortChange: (key: ImageSortKey) => void;
  onToggleSortDir: () => void;
  viewMode: 'grid' | 'table';
  setViewMode: (mode: 'grid' | 'table') => void;
  selectedImages: Set<string>;
  imageCount: number;
  isActionPending?: (action: string) => boolean;
  onSelectAll: () => void;
  onCleanPatterns: () => void;
  onRemoveDuplicates: () => void;
  onOrganizeFolders: () => void;
  onEditSpreadsheet: () => void;
  onAnalyzeSelected: () => void;
  onAnalyzeAll: () => void;
  onRenameWithAI: () => void;
}

const SORT_OPTIONS: { key: ImageSortKey; label: string }[] = [
  { key: 'name', label: 'Name' },
  { key: 'date', label: 'Date' },
  { key: 'size', label: 'Size' },
  { key: 'path', label: 'Folder' },
  { key: 'status', label: 'Status' }
];

function ActionBar({ 
  filter, 
  setFilter, 
  search,
  setSearch,
  sortKey,
  sortDir,
  onSortChange,
  onToggleSortDir,
  viewMode,
  setViewMode,
  selectedImages, 
  imageCount,
  isActionPending,
  onSelectAll, 
  onCleanPatterns,
  onRemoveDuplicates,
  onOrganizeFolders,
  onEditSpreadsheet,
  onAnalyzeSelected, 
  onAnalyzeAll, 
  onRenameWithAI 
}: ActionBarProps) {
  const filters = ['all', 'new', 'pending', 'analyzed', 'renamed', 'duplicates', 'to-delete'];
  const analyzeBusy = isActionPending?.('analyze');
  const renameBusy = isActionPending?.('rename') || isActionPending?.('clean');
  const organizeBusy = isActionPending?.('organize');
  
  return (
    <div className="action-bar">
      <div className="action-bar-left">
        <div className="filter-tabs">
          {filters.map(f => (
            <button 
              key={f}
              className={`filter-tab ${filter === f ? 'active' : ''} ${f === 'to-delete' ? 'danger' : ''}`}
              onClick={() => setFilter(f)}
            >
              {f === 'to-delete' ? 'To-delete' : f.charAt(0).toUpperCase() + f.slice(1)}
            </button>
          ))}
        </div>
        <div className="search-box">
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by name, title, or tags..."
          />
        </div>
        <div className="sort-controls" title="Sort images">
          <label className="sort-label" htmlFor="image-sort">Sort</label>
          <select
            id="image-sort"
            className="sort-select"
            value={sortKey}
            onChange={(e) => onSortChange(e.target.value as ImageSortKey)}
          >
            {SORT_OPTIONS.map(opt => (
              <option key={opt.key} value={opt.key}>
                {opt.label}
              </option>
            ))}
          </select>
          <button
            type="button"
            className="sort-dir-btn"
            onClick={onToggleSortDir}
            title={sortDir === 'asc' ? 'Ascending — click to reverse' : 'Descending — click to reverse'}
          >
            {sortDir === 'asc' ? '↑' : '↓'}
          </button>
        </div>
        <div className="view-toggle">
          <button
            className={viewMode === 'grid' ? 'active' : ''}
            onClick={() => setViewMode('grid')}
            title="Grid view"
          >
            ▤ Grid
          </button>
          <button
            className={viewMode === 'table' ? 'active' : ''}
            onClick={() => setViewMode('table')}
            title="Table view"
          >
            ☰ Table
          </button>
        </div>
      </div>

      <div className="actions">
        <button className="btn-ghost" onClick={onSelectAll}>
          {selectedImages.size === imageCount ? 'Deselect All' : 'Select All'}
        </button>
        <button
          className="btn-secondary"
          onClick={onEditSpreadsheet}
          disabled={selectedImages.size === 0 && imageCount === 0}
          title="Excel-like editor for catalog name, title, tags, category…"
        >
          📊 Edit sheet{selectedImages.size > 0 ? ` (${selectedImages.size})` : ''}
        </button>
        <button 
          className="btn-secondary" 
          onClick={onCleanPatterns} 
          title="Remove imgi_XX_, IMG_, etc."
        >
          🧹 Clean Prefixes
        </button>
        <button
          className="btn-secondary"
          onClick={onRemoveDuplicates}
          title="Delete duplicate files from this project (keeps one copy of each group)"
        >
          🗑️ Remove Duplicates
        </button>
        <button
          className="btn-secondary"
          onClick={onOrganizeFolders}
          disabled={organizeBusy}
          title="Create category folders and move files; mark junk as to-delete"
        >
          {organizeBusy ? <span className="spinner" /> : '📂 Organize Folders'}
        </button>
        <button 
          className="btn-secondary" 
          onClick={onAnalyzeSelected} 
          disabled={selectedImages.size === 0 || analyzeBusy}
        >
          {analyzeBusy ? <span className="spinner" /> : '🔍 Analyze Selected'}
        </button>
        <button className="btn-primary" onClick={onAnalyzeAll} disabled={analyzeBusy}>
          {analyzeBusy ? <span className="spinner" /> : '🤖 AI Analyze All'}
        </button>
        <button className="btn-primary" onClick={onRenameWithAI} disabled={renameBusy}>
          {renameBusy ? <span className="spinner" /> : '✨ Apply AI Names'}
        </button>
      </div>
    </div>
  );
}

function EmptyFiltered({
  onClearTags,
  hasTagFilters
}: {
  onClearTags: () => void;
  hasTagFilters: boolean;
}) {
  return (
    <div className="empty-state">
      <div className="empty-icon">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
          <path d="M4 4h16v2.5L14 14v6l-4 2v-8L4 6.5V4z" />
        </svg>
      </div>
      <h3>No images match</h3>
      <p>Try adjusting search or tag filters</p>
      {hasTagFilters && (
        <button type="button" className="btn-secondary" onClick={onClearTags}>
          Clear tag filters
        </button>
      )}
    </div>
  );
}

function EmptyImages() {
  return (
    <div className="empty-state">
      <div className="empty-icon">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
          <rect x="3" y="3" width="18" height="18" rx="2" />
          <circle cx="8.5" cy="8.5" r="1.5" />
          <path d="M21 15l-5-5L5 21" />
        </svg>
      </div>
      <h3>No images scanned</h3>
      <p>Click &quot;Scan Folder&quot; to find images in this project</p>
    </div>
  );
}
