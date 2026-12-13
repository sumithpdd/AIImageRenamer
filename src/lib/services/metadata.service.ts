/**
 * Batch metadata updates for spreadsheet-style editing.
 */

import { getImage, updateImage } from './image.service';
import { getOrCreateTaxonomy } from './taxonomy.service';

export interface MetadataPatch {
  imageId: string;
  suggestedName?: string;
  title?: string;
  description?: string;
  category?: string;
  subcategory?: string;
  scene?: string;
  /** Full tag list replacement when provided */
  tags?: string[];
}

export interface MetadataUpdateResult {
  imageId: string;
  success: boolean;
  error?: string;
  image?: any;
}

function sanitizeSuggestedName(raw: string): string {
  return raw
    .toLowerCase()
    .trim()
    .replace(/\.[a-z0-9]+$/i, '')
    .replace(/[^a-z0-9_]+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '')
    .slice(0, 60);
}

function uniqueTags(names: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of names) {
    const name = String(raw || '').trim().replace(/\s+/g, ' ');
    if (!name) continue;
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(name);
  }
  return out;
}

export async function updateImageMetadata(
  projectId: string,
  patch: MetadataPatch
): Promise<MetadataUpdateResult> {
  const { imageId } = patch;
  const imageResult = await getImage(projectId, imageId);
  if (!imageResult.success || !imageResult.image) {
    return { imageId, success: false, error: imageResult.error || 'Image not found' };
  }

  const image = imageResult.image;
  const metadata: any = { ...(image.metadata || {}) };
  const updates: Record<string, any> = {};

  if (typeof patch.suggestedName === 'string') {
    const name = sanitizeSuggestedName(patch.suggestedName);
    updates.suggestedName = name || null;
  }

  if (typeof patch.title === 'string') {
    metadata.title = patch.title.trim();
  }

  if (typeof patch.description === 'string') {
    metadata.description = patch.description.trim();
    updates.aiDescription = metadata.description || null;
  }

  if (typeof patch.category === 'string') {
    const category = patch.category.trim().toLowerCase();
    metadata.category = category || null;
    if (category) {
      const item = await getOrCreateTaxonomy('category', category);
      if (item) metadata.categoryId = item.id;
    } else {
      metadata.categoryId = null;
    }
  }

  if (typeof patch.subcategory === 'string') {
    metadata.subcategory = patch.subcategory.trim() || null;
  }

  if (typeof patch.scene === 'string') {
    metadata.scene = patch.scene.trim() || null;
  }

  if (Array.isArray(patch.tags)) {
    const tagNames = uniqueTags(patch.tags);
    const items = await Promise.all(tagNames.map(name => getOrCreateTaxonomy('tag', name)));
    metadata.tags = [];
    metadata.tagIds = [];
    for (let i = 0; i < tagNames.length; i++) {
      const item = items[i];
      if (!item) continue;
      metadata.tags.push(item.name);
      metadata.tagIds.push(item.id);
    }
  }

  updates.metadata = metadata;
  const updateResult = await updateImage(projectId, imageId, updates);
  if (!updateResult.success) {
    return { imageId, success: false, error: updateResult.error };
  }

  const final = await getImage(projectId, imageId);
  return { imageId, success: true, image: final.image };
}

export async function batchUpdateImageMetadata(
  projectId: string,
  patches: MetadataPatch[]
): Promise<{
  success: boolean;
  updated: number;
  failed: number;
  results: MetadataUpdateResult[];
}> {
  const results: MetadataUpdateResult[] = [];
  let updated = 0;
  let failed = 0;

  for (const patch of patches) {
    if (!patch?.imageId) {
      failed++;
      results.push({ imageId: '', success: false, error: 'Missing imageId' });
      continue;
    }
    const result = await updateImageMetadata(projectId, patch);
    results.push(result);
    if (result.success) updated++;
    else failed++;
  }

  return { success: failed === 0, updated, failed, results };
}
