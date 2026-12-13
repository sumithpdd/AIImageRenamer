'use client';

import { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { AnimatePresence } from 'framer-motion';
import { Header } from '@/components/Header';
import { Notification } from '@/components/Notification';
import { ProjectsView } from '@/components/ProjectsView';
import { ProjectView, ImageSortKey, ImageSortDir } from '@/components/ProjectView';
import { ImagePreview } from '@/components/ImagePreview';
import { CreateProjectModal } from '@/components/CreateProjectModal';
import { MetadataSpreadsheet } from '@/components/MetadataSpreadsheet';
import { JobViewer } from '@/components/JobViewer';
import { RunningJobsBar } from '@/components/RunningJobsBar';
import { UsageViewer } from '@/components/UsageViewer';
import { useNotification } from '@/hooks/useNotification';
import { useProjects } from '@/hooks/useProjects';
import { useImages } from '@/hooks/useImages';
import { useJobs, Job, formatJobType } from '@/hooks/useJobs';
import * as api from '@/lib/api';

const ACTION_BY_JOB_TYPE: Record<string, string> = {
  scan: 'scan',
  analyze: 'analyze',
  rename: 'rename',
  cleanup: 'duplicates',
  organize: 'organize'
};

export default function Home() {
  const [view, setView] = useState('projects');
  const [filter, setFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [sortKey, setSortKey] = useState<ImageSortKey>('name');
  const [sortDir, setSortDir] = useState<ImageSortDir>('asc');
  const [selectedTags, setSelectedTags] = useState<string[]>([]);
  const [previewImage, setPreviewImage] = useState<any>(null);
  const [showCreateProject, setShowCreateProject] = useState(false);
  const [showSpreadsheet, setShowSpreadsheet] = useState(false);
  const [showUsage, setShowUsage] = useState(false);
  const [health, setHealth] = useState({ hasGemini: false, hasFirebase: false });

  const { notification, showNotification } = useNotification();
  
  const { 
    projects, 
    currentProject, 
    setCurrentProject,
    loading: projectsLoading, 
    loadProjects, 
    createProject: createProjectFn,
    removeProject,
    refreshProject 
  } = useProjects(showNotification);

  const watchJobRef = useRef<(jobId: string) => void>(() => {});

  const {
    images,
    selectedImages,
    loading: imagesLoading,
    isActionPending,
    loadImages,
    scanFolder,
    rescanFolder,
    analyzeImages,
    renameWithAI,
    cleanPatterns,
    removeDuplicates,
    organizeFolders,
    renameSingleImage,
    removeImage,
    revealImageInFolder,
    updateImageTags,
    batchUpdateTags,
    batchUpdateMetadata,
    toggleSelect,
    selectAll,
    resetImages,
    clearPendingAction
  } = useImages(showNotification, refreshProject, (jobId) => watchJobRef.current(jobId));

  const handleJobComplete = useCallback(async (job: Job) => {
    if (job.type === 'scan') {
      clearPendingAction('scan');
      clearPendingAction('rescan');
    } else {
      const action = ACTION_BY_JOB_TYPE[job.type];
      if (action) {
        clearPendingAction(action);
      }
    }
    if (job.type === 'rename' && job.config?.usePatternClean) {
      clearPendingAction('clean');
    }

    if (currentProject?.id === job.projectId) {
      await loadImages(job.projectId);
      await refreshProject();
    }

    const typeLabel = formatJobType(job.type);
    if (job.status === 'completed') {
      showNotification(`${typeLabel} finished: ${job.statusMessage}`);
    } else if (job.status === 'failed') {
      showNotification(`${typeLabel} failed: ${job.statusMessage}`, 'error');
    } else if (job.status === 'cancelled') {
      showNotification(`${typeLabel} cancelled`, 'warning');
    }
  }, [currentProject?.id, showNotification, refreshProject, loadImages, clearPendingAction]);

  const {
    jobs,
    runningJobs,
    projectRunningJobs,
    selectedJob,
    isOpen: jobViewerOpen,
    openJobViewer,
    closeJobViewer,
    cancelJob,
    removeJob,
    setSelectedJob,
    fetchJobs,
    watchJob
  } = useJobs(undefined, { onJobComplete: handleJobComplete });

  watchJobRef.current = watchJob;

  // Initialize once — jobs hook already fetches on mount; don't re-run when fetchJobs identity changes
  useEffect(() => {
    const init = async () => {
      try {
        const healthData = await api.checkHealth();
        setHealth(healthData);
      } catch (err) {
        console.error('Health check failed:', err);
      }
      loadProjects();
    };
    init();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const projectTags = useMemo(() => {
    const counts = new Map<string, number>();
    for (const img of images) {
      for (const tag of img.metadata?.tags || []) {
        const name = String(tag).trim();
        if (!name) continue;
        counts.set(name, (counts.get(name) || 0) + 1);
      }
    }
    return Array.from(counts.entries())
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  }, [images]);

  const tagSuggestions = useMemo(
    () => projectTags.map(t => t.name),
    [projectTags]
  );

  // Keep preview in sync when image tags / metadata change
  useEffect(() => {
    setPreviewImage((prev: any) => {
      if (!prev) return prev;
      const fresh = images.find(img => img.id === prev.id);
      return fresh || prev;
    });
  }, [images]);

  const handleSortChange = useCallback((key: ImageSortKey) => {
    setSortKey(key);
    // Newest / largest first feels natural for date & size
    setSortDir(key === 'date' || key === 'size' ? 'desc' : 'asc');
  }, []);

  const handleToggleSortDir = useCallback(() => {
    setSortDir(prev => (prev === 'asc' ? 'desc' : 'asc'));
  }, []);

  // Filter + sort images based on current controls
  const filteredImages = useMemo(() => {
    let base = images;

    switch (filter) {
      case 'new':
        base = base.filter(img => !!img.isNew);
        break;
      case 'duplicates':
        base = base.filter(img => img.isDuplicate);
        break;
      case 'analyzed':
        base = base.filter(img => img.suggestedName);
        break;
      case 'renamed':
        base = base.filter(img => img.renamed);
        break;
      case 'pending':
        base = base.filter(img => !img.suggestedName && !img.renamed);
        break;
      case 'to-delete':
        base = base.filter(img =>
          (img.metadata?.tags || []).some((t: string) => String(t).toLowerCase() === 'to-delete')
        );
        break;
      default:
        break;
    }

    if (selectedTags.length > 0) {
      const required = selectedTags.map(t => t.toLowerCase());
      base = base.filter(img => {
        const imgTags = (img.metadata?.tags || []).map((t: string) => t.toLowerCase());
        return required.every(t => imgTags.includes(t));
      });
    }

    if (search.trim()) {
      const q = search.toLowerCase();
      base = base.filter(img => {
        const nameMatch =
          img.currentName?.toLowerCase().includes(q) ||
          img.originalName?.toLowerCase().includes(q) ||
          img.suggestedName?.toLowerCase().includes(q) ||
          img.relativePath?.toLowerCase().includes(q) ||
          img.relativeDir?.toLowerCase().includes(q);

        const title = img.metadata?.title || '';
        const desc = img.metadata?.description || img.aiDescription || '';
        const tags = (img.metadata?.tags || []).join(' ');
        const category = img.metadata?.category || '';
        const subcategory = img.metadata?.subcategory || '';
        const scene = img.metadata?.scene || '';

        const metaMatch =
          title.toLowerCase().includes(q) ||
          desc.toLowerCase().includes(q) ||
          tags.toLowerCase().includes(q) ||
          category.toLowerCase().includes(q) ||
          subcategory.toLowerCase().includes(q) ||
          scene.toLowerCase().includes(q);

        return nameMatch || metaMatch;
      });
    }

    const dir = sortDir === 'asc' ? 1 : -1;
    const sorted = [...base].sort((a, b) => {
      let cmp = 0;
      switch (sortKey) {
        case 'date': {
          const da = new Date(a.analyzedAt || a.scannedAt || a.createdAt || 0).getTime();
          const db = new Date(b.analyzedAt || b.scannedAt || b.createdAt || 0).getTime();
          cmp = da - db;
          break;
        }
        case 'size':
          cmp = (a.size || 0) - (b.size || 0);
          break;
        case 'path':
          cmp = String(a.relativePath || a.relativeDir || '').localeCompare(
            String(b.relativePath || b.relativeDir || ''),
            undefined,
            { sensitivity: 'base' }
          );
          break;
        case 'status':
          cmp = String(a.status || '').localeCompare(String(b.status || ''), undefined, {
            sensitivity: 'base'
          });
          break;
        case 'name':
        default:
          cmp = String(a.currentName || a.originalName || '').localeCompare(
            String(b.currentName || b.originalName || ''),
            undefined,
            { sensitivity: 'base', numeric: true }
          );
          break;
      }
      if (cmp !== 0) return cmp * dir;
      return String(a.id || '').localeCompare(String(b.id || '')) * dir;
    });

    return sorted;
  }, [images, filter, search, selectedTags, sortKey, sortDir]);

  const stats = useMemo(() => ({
    total: images.length,
    new: images.filter(img => !!img.isNew).length,
    analyzed: images.filter(img => img.suggestedName).length,
    renamed: images.filter(img => img.renamed).length,
    duplicates: images.filter(img => img.isDuplicate).length,
    pending: images.filter(img => !img.suggestedName && !img.renamed).length
  }), [images]);

  const isBusy = projectRunningJobs.length > 0 || isActionPending('scan') || isActionPending('rescan');

  const handleCreateProject = async (name: string, folderPath: string, description: string) => {
    const project = await createProjectFn(name, folderPath, description);
    if (project) {
      setShowCreateProject(false);
      handleOpenProject(project);
    }
  };

  const handleOpenProject = async (project: any) => {
    setCurrentProject(project);
    setView('project');
    resetImages();
    await loadImages(project.id);
    fetchJobs();
  };

  const handleBackToProjects = () => {
    setView('projects');
    setCurrentProject(null);
    resetImages();
    setSearch('');
    setSelectedTags([]);
  };

  const handleToggleTagFilter = (tag: string) => {
    setSelectedTags(prev => {
      const key = tag.toLowerCase();
      const exists = prev.some(t => t.toLowerCase() === key);
      if (exists) return prev.filter(t => t.toLowerCase() !== key);
      return [...prev, tag];
    });
  };

  const handleClearTagFilters = () => setSelectedTags([]);

  const handleBatchAddTag = async (tag: string) => {
    if (!currentProject) return;
    await batchUpdateTags(currentProject.id, Array.from(selectedImages), { add: [tag] });
  };

  const handlePreviewAddTag = async (tag: string) => {
    if (!currentProject || !previewImage) return;
    await updateImageTags(currentProject.id, previewImage.id, { add: [tag] });
  };

  const handlePreviewRemoveTag = async (tag: string) => {
    if (!currentProject || !previewImage) return;
    await updateImageTags(currentProject.id, previewImage.id, { remove: [tag] });
  };

  const handleDeleteProject = async (projectId: string) => {
    await removeProject(projectId);
  };

  const handleScanProject = async () => {
    if (currentProject) {
      await scanFolder(currentProject.id);
    }
  };

  const handleRescanProject = async () => {
    if (currentProject) {
      await rescanFolder(currentProject.id);
    }
  };

  const handleAnalyzeSelected = async () => {
    if (currentProject) {
      await analyzeImages(currentProject.id, Array.from(selectedImages));
    }
  };

  const handleAnalyzeAll = async () => {
    if (currentProject) {
      const pendingIds = images
        .filter(img => !img.suggestedName)
        .map(img => img.id);
      
      if (pendingIds.length === 0) {
        showNotification('All images already analyzed', 'info');
        return;
      }
      await analyzeImages(currentProject.id, pendingIds);
    }
  };

  const handleRenameWithAI = async () => {
    if (currentProject && confirm(`Rename images using AI suggestions?`)) {
      await renameWithAI(currentProject.id);
    }
  };

  const handleCleanPatterns = async () => {
    if (currentProject && confirm(`Clean prefixes from filenames?`)) {
      await cleanPatterns(currentProject.id);
    }
  };

  const handleRemoveDuplicates = async () => {
    if (currentProject && confirm(`Remove duplicate images (keep one copy of each)? This will also delete duplicates from disk and cloud storage.`)) {
      await removeDuplicates(currentProject.id);
    }
  };

  const handleOrganizeFolders = async () => {
    if (
      currentProject &&
      confirm(
        `Organize images under ${currentProject.folderPath} into category folders (Screenshots, Presentations, Products, …), nest by relationship tags, and mark junk as to-delete?`
      )
    ) {
      await organizeFolders(currentProject.id, { markToDelete: true });
    }
  };

  const spreadsheetImages = useMemo(() => {
    if (selectedImages.size > 0) {
      return images.filter(img => selectedImages.has(img.id));
    }
    return filteredImages.slice(0, 200);
  }, [images, selectedImages, filteredImages]);

  const handleOpenSpreadsheet = () => {
    if (spreadsheetImages.length === 0) {
      showNotification('Select images first (or filter the grid)', 'warning');
      return;
    }
    if (selectedImages.size === 0 && filteredImages.length > 200) {
      showNotification('Opening first 200 filtered images — select specific ones for a smaller sheet', 'info');
    }
    setShowSpreadsheet(true);
  };

  const handleSaveSpreadsheet = async (updates: Array<{
    imageId: string;
    suggestedName?: string;
    title?: string;
    description?: string;
    category?: string;
    subcategory?: string;
    tags?: string[];
  }>) => {
    if (!currentProject) return null;
    return batchUpdateMetadata(currentProject.id, updates);
  };

  const handleRenameSingle = (image: any, newName: string) => {
    if (currentProject) {
      renameSingleImage(currentProject.id, image, newName);
    }
  };

  const handleDeleteImage = (image: any) => {
    if (
      currentProject &&
      confirm(
        `Delete "${image.currentName}" from the project AND from disk?\n\n${image.path || currentProject.folderPath}`
      )
    ) {
      removeImage(currentProject.id, image, true);
    }
  };

  const handleRevealImage = (image: any) => {
    revealImageInFolder(image);
  };

  const handleSelectAll = () => {
    selectAll(filteredImages);
  };

  const handleOpenJob = (job?: Job) => {
    openJobViewer(job);
  };

  return (
    <div className="app">
      <AnimatePresence>
        {notification && <Notification notification={notification} />}
      </AnimatePresence>

      <Header 
        health={health}
        view={view}
        currentProject={currentProject}
        onBackToProjects={handleBackToProjects}
        jobs={jobs}
        runningJobs={runningJobs}
        onOpenJobs={() => handleOpenJob()}
        onOpenUsage={() => setShowUsage(true)}
      />

      <main className="main">
        {view === 'projects' ? (
          <ProjectsView
            projects={projects}
            onOpenProject={handleOpenProject}
            onDeleteProject={handleDeleteProject}
            onCreateProject={() => setShowCreateProject(true)}
          />
        ) : (
          <>
            <RunningJobsBar
              jobs={projectRunningJobs}
              onViewJobs={() => handleOpenJob()}
              onSelectJob={handleOpenJob}
            />
            <ProjectView
              project={currentProject}
              images={filteredImages}
              stats={stats}
              filter={filter}
              setFilter={setFilter}
              search={search}
              setSearch={setSearch}
              sortKey={sortKey}
              sortDir={sortDir}
              onSortChange={handleSortChange}
              onToggleSortDir={handleToggleSortDir}
              selectedTags={selectedTags}
              projectTags={projectTags}
              onToggleTagFilter={handleToggleTagFilter}
              onClearTagFilters={handleClearTagFilters}
              onBatchAddTag={handleBatchAddTag}
              selectedImages={selectedImages}
              loading={imagesLoading}
              isBusy={isBusy}
              isActionPending={isActionPending}
              onScan={handleScanProject}
              onRescan={handleRescanProject}
              onAnalyzeSelected={handleAnalyzeSelected}
              onAnalyzeAll={handleAnalyzeAll}
              onRenameWithAI={handleRenameWithAI}
              onCleanPatterns={handleCleanPatterns}
              onRemoveDuplicates={handleRemoveDuplicates}
              onOrganizeFolders={handleOrganizeFolders}
              onEditSpreadsheet={handleOpenSpreadsheet}
              onToggleSelect={toggleSelect}
              onSelectAll={handleSelectAll}
              onPreview={setPreviewImage}
              onRename={handleRenameSingle}
              onDelete={handleDeleteImage}
              onRevealInFolder={handleRevealImage}
            />
          </>
        )}
      </main>

      <AnimatePresence>
        {showCreateProject && (
          <CreateProjectModal
            onClose={() => setShowCreateProject(false)}
            onCreate={handleCreateProject}
            loading={projectsLoading}
          />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {previewImage && (
          <ImagePreview
            image={previewImage}
            tagSuggestions={tagSuggestions}
            imageIndex={Math.max(0, filteredImages.findIndex(img => img.id === previewImage.id))}
            imageCount={filteredImages.length}
            onClose={() => setPreviewImage(null)}
            onPrev={() => {
              const idx = filteredImages.findIndex(img => img.id === previewImage.id);
              if (idx > 0) setPreviewImage(filteredImages[idx - 1]);
            }}
            onNext={() => {
              const idx = filteredImages.findIndex(img => img.id === previewImage.id);
              if (idx >= 0 && idx < filteredImages.length - 1) {
                setPreviewImage(filteredImages[idx + 1]);
              }
            }}
            onRename={(newName: string) => {
              handleRenameSingle(previewImage, newName);
              setPreviewImage(null);
            }}
            onDelete={() => {
              const idx = filteredImages.findIndex(img => img.id === previewImage.id);
              const next =
                filteredImages[idx + 1] ||
                filteredImages[idx - 1] ||
                null;
              handleDeleteImage(previewImage);
              setPreviewImage(next);
            }}
            onRevealInFolder={() => handleRevealImage(previewImage)}
            onAddTag={handlePreviewAddTag}
            onRemoveTag={handlePreviewRemoveTag}
            onFilterTag={(tag) => {
              handleToggleTagFilter(tag);
              setPreviewImage(null);
            }}
          />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {showSpreadsheet && (
          <MetadataSpreadsheet
            images={spreadsheetImages}
            onClose={() => setShowSpreadsheet(false)}
            onSave={handleSaveSpreadsheet}
          />
        )}
      </AnimatePresence>

      <JobViewer
        jobs={jobs}
        selectedJob={selectedJob}
        isOpen={jobViewerOpen}
        onClose={closeJobViewer}
        onSelectJob={setSelectedJob}
        onCancelJob={cancelJob}
        onRemoveJob={removeJob}
      />

      <UsageViewer
        isOpen={showUsage}
        onClose={() => setShowUsage(false)}
        projectId={currentProject?.id}
        projectName={currentProject?.name}
      />
    </div>
  );
}
