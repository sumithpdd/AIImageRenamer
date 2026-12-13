import fs from 'fs/promises';
import path from 'path';
import { updateJobProgress, completeJob, shouldStopJob } from '@/lib/jobs';
import { BATCH_CONCURRENCY, processConcurrently } from '@/lib/utils/batch.utils';
import { getProjectImages, updateImage } from '@/lib/services/image.service';
import { getOrCreateTaxonomy } from '@/lib/services/taxonomy.service';

export interface OrganizeWorkerParams {
  projectId: string;
  projectName: string;
  folderPath: string;
  jobId: string;
  /** Also stamp junk candidates with to-delete */
  markToDelete?: boolean;
  dryRun?: boolean;
}

export interface OrganizeWorkerResult {
  jobId: string;
  moved: number;
  skipped: number;
  markedToDelete: number;
  errors: number;
  foldersCreated: string[];
}

/** Map AI categories → tidy top-level folders */
const CATEGORY_FOLDERS: Record<string, string> = {
  'website-screenshot': 'Website-Screenshots',
  screenshot: 'Screenshots',
  presentation: 'Presentations',
  product: 'Stock-Product-Images',
  stock: 'Stock-Product-Images',
  banner: 'Event-Banners',
  logo: 'Logos-Icons',
  icon: 'Logos-Icons',
  'ai-generated': 'AI-Generated',
  photo: 'Personal-Photos',
  design: 'Misc-Design',
  graphic: 'Misc-Design',
  illustration: 'Misc-Design',
  artwork: 'Misc-Design',
  event: 'Events',
  social: 'Social',
  document: 'Documents',
  marketing: 'Marketing',
};

/** Secondary relationship folders (only when distinct from primary) */
const RELATIONSHIP_TAGS = [
  'product',
  'ecommerce',
  'event',
  'sitecore',
  'marketing',
  'corporate',
  'personal',
  'ai-generated',
  'presentation',
  'dashboard',
  'legal',
  'finance',
  'automotive'
] as const;

const RELATIONSHIP_FOLDER: Record<string, string> = {
  product: 'Products',
  ecommerce: 'Ecommerce',
  event: 'Events',
  sitecore: 'Sitecore',
  marketing: 'Marketing',
  corporate: 'Corporate',
  personal: 'Personal',
  'ai-generated': 'AI-Generated',
  presentation: 'Presentations',
  dashboard: 'Dashboards',
  legal: 'Legal',
  finance: 'Finance',
  automotive: 'Automotive'
};

const JUNK_NAME_PATTERNS = [
  /^solid_black/i,
  /^black_square/i,
  /^blurry_/i,
  /^default\.png$/i,
  /^imgi_\d+_default/i,
  /pause_icon/i,
  /play_button/i,
  /magnifying_glass_icon/i,
  /left_arrow/i,
  /down_arrow/i,
  /fullscreen_icon/i,
  /inward_arrows/i
];

function sanitizeFolderSegment(name: string): string {
  return name
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^\.+|\.+$/g, '')
    .slice(0, 60) || 'Misc';
}

function normalizeTags(img: any): string[] {
  return (img.metadata?.tags || [])
    .map((t: any) => String(t).toLowerCase().trim())
    .filter(Boolean);
}

function resolvePrimaryFolder(img: any): string {
  const tags = normalizeTags(img);
  if (tags.includes('to-delete')) return '_To-Delete';

  const category = String(img.metadata?.category || '').toLowerCase().trim();
  if (category && CATEGORY_FOLDERS[category]) {
    return CATEGORY_FOLDERS[category];
  }

  for (const tag of tags) {
    if (CATEGORY_FOLDERS[tag]) return CATEGORY_FOLDERS[tag];
  }

  // Keep existing meaningful top-level folders when category unknown
  const existingTop = String(img.relativeDir || '').split(/[/\\]/)[0];
  if (existingTop && Object.values(CATEGORY_FOLDERS).includes(existingTop)) {
    return existingTop;
  }

  return 'Misc';
}

function resolveRelationshipFolder(img: any, primary: string): string | null {
  if (primary === '_To-Delete') return null;
  const tags = normalizeTags(img);
  const primaryLower = primary.toLowerCase();

  for (const tag of RELATIONSHIP_TAGS) {
    if (!tags.includes(tag)) continue;
    const folder = RELATIONSHIP_FOLDER[tag];
    if (!folder) continue;
    if (folder.toLowerCase() === primaryLower) continue;
    // Avoid Screenshots/Screenshots style noise
    if (primaryLower.includes(folder.toLowerCase())) continue;
    return folder;
  }
  return null;
}

function shouldMarkToDelete(img: any): boolean {
  const tags = normalizeTags(img);
  if (tags.includes('to-delete')) return false;
  if (img.isDuplicate) return true;

  const name = String(img.currentName || img.originalName || '');
  if (JUNK_NAME_PATTERNS.some(re => re.test(name))) return true;

  // Tiny generic UI chrome leftovers
  const size = Number(img.size || 0);
  if (size > 0 && size < 15_000 && tags.some(t => t === 'icon' || t === 'ui')) {
    return true;
  }

  return false;
}

async function ensureUniquePath(targetPath: string): Promise<string> {
  try {
    await fs.access(targetPath);
  } catch {
    return targetPath;
  }

  const ext = path.extname(targetPath);
  const base = targetPath.slice(0, -ext.length);
  let n = 1;
  while (true) {
    const candidate = `${base}_${n}${ext}`;
    try {
      await fs.access(candidate);
      n++;
    } catch {
      return candidate;
    }
  }
}

export async function runOrganizeWorker(
  params: OrganizeWorkerParams
): Promise<OrganizeWorkerResult> {
  const {
    projectId,
    folderPath,
    jobId,
    markToDelete = true,
    dryRun = false
  } = params;

  const imagesResult = await getProjectImages(projectId);
  const images = imagesResult.success && imagesResult.images ? imagesResult.images : [];

  await updateJobProgress(jobId, {
    processedItems: 0,
    statusMessage: `Planning folders for ${images.length} images…`
  });

  // Optional: stamp to-delete tags first so folder routing picks them up
  let markedToDelete = 0;
  if (markToDelete) {
    const candidates = images.filter(shouldMarkToDelete);
    const tagTaxonomy = await getOrCreateTaxonomy('tag', 'to-delete');

    for (const img of candidates) {
      if (shouldStopJob(jobId)) break;
      const tags = normalizeTags(img);
      const nextTags = Array.from(new Set([...tags, 'to-delete']));
      const tagIds = Array.from(
        new Set([...(img.metadata?.tagIds || []), tagTaxonomy?.id].filter(Boolean))
      );

      if (!dryRun) {
        await updateImage(projectId, img.id, {
          metadata: {
            ...img.metadata,
            tags: nextTags,
            tagIds
          }
        });
      }
      img.metadata = { ...img.metadata, tags: nextTags, tagIds };
      markedToDelete++;
    }

    await updateJobProgress(jobId, {
      statusMessage: `Marked ${markedToDelete} images as to-delete; organizing…`
    });
  }

  const plans = images.map(img => {
    const primary = resolvePrimaryFolder(img);
    const relationship = resolveRelationshipFolder(img, primary);
    const segments = [primary, relationship].filter(Boolean).map(s => sanitizeFolderSegment(String(s)));
    const relativeDir = segments.join(path.sep);
    const fileName = img.currentName || img.originalName || path.basename(img.path);
    const targetPath = path.join(folderPath, relativeDir, fileName);
    const currentPath = img.path;
    const alreadyThere =
      path.normalize(currentPath).toLowerCase() === path.normalize(targetPath).toLowerCase();

    return { img, relativeDir, targetPath, currentPath, fileName, alreadyThere, segments };
  });

  const foldersCreated = new Set<string>();
  const counts = { moved: 0, skipped: 0, error: 0 };

  await updateJobProgress(jobId, {
    statusMessage: `Moving into category folders (${BATCH_CONCURRENCY.rename} parallel)…`
  });

  await processConcurrently(
    plans,
    BATCH_CONCURRENCY.rename,
    async (plan) => {
      if (shouldStopJob(jobId)) {
        return { ok: false, skipped: true };
      }

      const label = plan.img.relativePath || plan.fileName;
      await updateJobProgress(jobId, {
        currentTarget: { name: label, status: 'running' }
      });

      try {
        if (plan.alreadyThere) {
          counts.skipped++;
          await updateJobProgress(jobId, {
            successCount: counts.moved,
            currentTarget: { name: label, status: 'completed', data: { skipped: true } }
          });
          return { ok: true, skipped: true };
        }

        if (dryRun) {
          counts.moved++;
          foldersCreated.add(plan.relativeDir);
          await updateJobProgress(jobId, {
            successCount: counts.moved,
            currentTarget: {
              name: label,
              status: 'completed',
              data: { dryRun: true, to: plan.relativeDir }
            }
          });
          return { ok: true };
        }

        const dir = path.join(folderPath, plan.relativeDir);
        await fs.mkdir(dir, { recursive: true });
        foldersCreated.add(plan.relativeDir);

        const uniquePath = await ensureUniquePath(plan.targetPath);
        await fs.rename(plan.currentPath, uniquePath);

        const finalName = path.basename(uniquePath);
        const relativePath = path.relative(folderPath, uniquePath);

        await updateImage(projectId, plan.img.id, {
          path: uniquePath,
          currentName: finalName,
          relativePath,
          relativeDir: plan.relativeDir,
          metadata: {
            ...plan.img.metadata,
            sourceFolder: plan.relativeDir
          }
        });

        counts.moved++;
        await updateJobProgress(jobId, {
          successCount: counts.moved,
          currentTarget: {
            name: label,
            status: 'completed',
            data: { to: plan.relativeDir }
          }
        });
        return { ok: true };
      } catch (err: any) {
        counts.error++;
        await updateJobProgress(jobId, {
          errorCount: counts.error,
          currentTarget: {
            name: label,
            status: 'failed',
            error: err?.message || String(err)
          }
        });
        return { ok: false };
      }
    },
    {
      shouldCancel: () => shouldStopJob(jobId),
      onItemComplete: async (completed, total) => {
        await updateJobProgress(jobId, {
          processedItems: completed,
          successCount: counts.moved,
          errorCount: counts.error,
          statusMessage: `Organizing ${completed}/${total} · moved ${counts.moved}, skipped ${counts.skipped}`
        });
      }
    }
  );

  const status = shouldStopJob(jobId)
    ? 'failed'
    : counts.error === images.length && images.length > 0
      ? 'failed'
      : 'completed';

  await completeJob(jobId, {
    status,
    statusMessage: shouldStopJob(jobId)
      ? `Organize cancelled after ${counts.moved} moves`
      : `Organized ${counts.moved} files into ${foldersCreated.size} folders` +
        (markedToDelete ? `, marked ${markedToDelete} to-delete` : '') +
        (counts.error ? `, ${counts.error} failed` : '')
  });

  return {
    jobId,
    moved: counts.moved,
    skipped: counts.skipped,
    markedToDelete,
    errors: counts.error,
    foldersCreated: Array.from(foldersCreated).sort()
  };
}
