import fs from 'fs/promises';
import path from 'path';
import { getGenAI, getCandidateModels, getDefaultModel } from '@/lib/gemini';
import { MIME_TYPES } from '@/lib/helpers';
import { updateJobProgress, completeJob, shouldStopJob, getJob } from '@/lib/jobs';
import { BATCH_CONCURRENCY, processConcurrently } from '@/lib/utils/batch.utils';
import { formatGoogleError, isTransientGoogleError, withRetries } from '@/lib/utils/retry.utils';
import { updateProjectStats } from '@/lib/services/project.service';
import { getImage, updateImage } from '@/lib/services/image.service';
import { getOrCreateTaxonomy } from '@/lib/services/taxonomy.service';
import { recordJobUsage } from '@/lib/services/usage.service';
import {
  addUsage,
  emptyUsage,
  estimateCostUsd,
  extractUsageFromResponse,
  type TokenUsage
} from '@/lib/usage';

const ANALYSIS_PROMPT = `You are organizing a messy media library for cleanup. Analyze this image and return ONLY valid JSON.

{
  "suggestedName": "descriptive_filename_max_40_chars",
  "title": "A short descriptive title for this image",
  "description": "A detailed 2-3 sentence description of what's in the image",
  "tags": ["tag1", "tag2", "tag3"],
  "colors": ["primary_color", "secondary_color", "accent_color"],
  "objects": ["main_object", "object2", "object3"],
  "category": "one of: photo, illustration, graphic, screenshot, website-screenshot, presentation, logo, icon, banner, product, stock, document, artwork, ai-generated, design, social, event",
  "subcategory": "more specific e.g. landscape, portrait, ecommerce, slide, desktop-ui, mobile-ui, marketing, interior, food, personal",
  "style": "style like modern, vintage, minimalist, colorful, corporate",
  "mood": "mood like peaceful, energetic, professional, cozy",
  "textVisible": false,
  "scene": "short scene e.g. outdoor, product-shot, slide-deck, browser-ui, people",
  "confidence": 0.95
}

Cleanup classification (CRITICAL — tags may include MULTIPLE of these when they apply):
- Always add "product" to tags when the image shows a sellable product, packaging, ecommerce listing, or product photography (phones, cars, food packaging, merch, etc.).
- Always add "screenshot" to tags for OS/app UI captures, phone screen grabs, or browser chrome. Prefer category "screenshot".
- Always add "website-screenshot" for full-page or site captures (often filenames like screencapture-*). Prefer category "website-screenshot".
- Always add "presentation" for slides, decks, Keynote/PowerPoint-style layouts, speaker grids, or presentation graphics. Prefer category "presentation" when that is the primary type.
- An image can be multi-tagged, e.g. ["product", "screenshot", "iphone"] or ["presentation", "event", "speakers"].
- Also add useful cleanup tags: ai-generated, logo, icon, banner, social, personal, duplicate-candidate (only if it looks like a near-copy of a common stock/marketing asset).

Rules for suggestedName:
- Lowercase only; underscores instead of spaces; max 40 chars; no extension
- Prefer meaning over original filename junk (ChatGPT Image…, imgi_…, screencapture-…)
- Good: "iphone_16_pro_desert_titanium" / "eastwest_homepage_desktop" / "aidevcamp_halloween_speakers"

If a folder context is provided, treat it as a soft hint only — trust the pixels more.

Return ONLY valid JSON, no markdown, no explanation.`;

function buildAnalysisPrompt(folderHint?: string | null): string {
  if (!folderHint) return ANALYSIS_PROMPT;
  return `${ANALYSIS_PROMPT}\n\nFolder context (soft hint): ${folderHint}`;
}

export interface AnalyzeWorkerParams {
  projectId: string;
  imageIds: string[];
  jobId: string;
}

export interface AnalyzeResultItem {
  imageId: string;
  suggestedName?: string;
  metadata?: any;
  error?: string;
  success: boolean;
  usage?: TokenUsage;
  model?: string;
}

export interface AnalyzeWorkerResult {
  results: AnalyzeResultItem[];
  analyzed: number;
  errors: number;
  jobId: string;
  usage: TokenUsage;
  costUsd: number;
}

async function analyzeSingleImage(
  projectId: string,
  imageId: string,
  genAI: NonNullable<ReturnType<typeof getGenAI>>
): Promise<AnalyzeResultItem> {
  const modelName = getDefaultModel();
  let usedModel = modelName;

  try {
    const imageResult = await getImage(projectId, imageId);
    if (!imageResult.success || !imageResult.image) {
      return { imageId, error: 'Image not found', success: false };
    }

    const imageData = imageResult.image;
    const imagePath = imageData.path;

    try {
      await fs.access(imagePath);
    } catch {
      return { imageId, error: `File not found: ${imagePath}`, success: false };
    }

    const imageBuffer = await fs.readFile(imagePath);
    const base64Image = imageBuffer.toString('base64');
    const ext = path.extname(imagePath).toLowerCase();
    const modelsToTry = getCandidateModels();

    let responseText: string | null = null;
    let lastError: any = null;
    let callUsage = emptyUsage();

    for (const tryModel of modelsToTry) {
      try {
        const res = await withRetries(
          async () => {
            const out = await genAI.models.generateContent({
              model: tryModel,
              contents: [
                {
                  inlineData: {
                    mimeType: MIME_TYPES[ext] || 'image/jpeg',
                    data: base64Image
                  }
                },
                { text: buildAnalysisPrompt(imageData.relativeDir || imageData.metadata?.sourceFolder) }
              ]
            });
            let text = (out as any).text?.trim?.() ?? null;
            if (!text) {
              text = (out as any).response?.text?.()?.trim?.() ?? null;
            }
            if (!text) throw new Error('Empty response from Gemini');
            return { out, text, usage: extractUsageFromResponse(out) };
          },
          {
            retries: 3,
            baseDelayMs: 1000,
            onRetry: (err, attempt, delayMs) => {
              console.warn(
                `⏳ Gemini retry ${attempt} for ${imageData.currentName} (${tryModel}) in ${delayMs}ms: ${formatGoogleError(err)}`
              );
            }
          }
        );

        usedModel = tryModel;
        responseText = res.text;
        callUsage = res.usage;
        break;
      } catch (modelError: any) {
        lastError = modelError;
        const msg = String(modelError?.message || modelError);
        // Try next candidate model for missing models; also for stubborn transients
        if (
          msg.includes('404') ||
          msg.toLowerCase().includes('not found') ||
          isTransientGoogleError(modelError)
        ) {
          continue;
        }
        throw modelError;
      }
    }

    if (!responseText) {
      throw new Error(
        `No working model found. Last error: ${formatGoogleError(lastError)}`
      );
    }

    let analysisResult: any;
    try {
      let cleanJson = responseText;
      if (cleanJson.startsWith('```')) {
        cleanJson = cleanJson.replace(/```json\n?/g, '').replace(/```\n?/g, '');
      }
      analysisResult = JSON.parse(cleanJson);
    } catch {
      const nameMatch = responseText.match(/suggestedName["\s:]+([a-z0-9_]+)/i);
      analysisResult = {
        suggestedName: nameMatch ? nameMatch[1].toLowerCase().slice(0, 40) : 'image',
        description: 'Analysis parsing failed',
        tags: [],
        colors: [],
        objects: [],
        confidence: 0.5
      };
    }

    const suggestedName = (analysisResult.suggestedName || 'image')
      .toLowerCase()
      .replace(/[^a-z0-9_]/g, '_')
      .replace(/_+/g, '_')
      .slice(0, 40);

    const categoryName = (analysisResult.category || 'photo').toString().toLowerCase().trim();
    const colorNames: string[] = Array.isArray(analysisResult.colors)
      ? analysisResult.colors.map((c: any) => String(c)).slice(0, 5)
      : [];
    const styleName = analysisResult.style || null;
    const moodName = analysisResult.mood || null;

    // Ensure cleanup facets are filterable as tags (multi-tag allowed)
    const CLEANUP_FACETS = [
      'product',
      'screenshot',
      'website-screenshot',
      'presentation',
      'logo',
      'icon',
      'banner',
      'ai-generated',
      'social',
      'personal',
      'event'
    ];
    const rawTags: string[] = Array.isArray(analysisResult.tags)
      ? analysisResult.tags
          .map((t: any) => String(t).toLowerCase().trim())
          .filter((t: string) => Boolean(t))
      : [];
    if (CLEANUP_FACETS.includes(categoryName) && !rawTags.includes(categoryName)) {
      rawTags.unshift(categoryName);
    }
    // Dedupe while preserving order
    const tagNames: string[] = Array.from(new Set(rawTags)).slice(0, 12);

    const [tagItems, colorItems, categoryItem, styleItem, moodItem] = await Promise.all([
      Promise.all(tagNames.map((name: string) => getOrCreateTaxonomy('tag', name))),
      Promise.all(colorNames.map((name: string) => getOrCreateTaxonomy('color', name))),
      getOrCreateTaxonomy('category', categoryName),
      styleName ? getOrCreateTaxonomy('style', styleName) : Promise.resolve(null),
      moodName ? getOrCreateTaxonomy('mood', moodName) : Promise.resolve(null)
    ]);

    const now = new Date().toISOString();
    const metadata = {
      ...imageData.metadata,
      title: analysisResult.title || suggestedName.replace(/_/g, ' '),
      description: analysisResult.description || null,
      tags: tagNames,
      colors: colorNames,
      objects: Array.isArray(analysisResult.objects) ? analysisResult.objects.slice(0, 10) : [],
      category: categoryName,
      subcategory: analysisResult.subcategory || null,
      style: styleName,
      mood: moodName,
      textVisible: typeof analysisResult.textVisible === 'boolean' ? analysisResult.textVisible : undefined,
      scene: analysisResult.scene || null,
      sourceFolder: imageData.relativeDir || imageData.metadata?.sourceFolder || null,
      tagIds: tagItems.filter(Boolean).map(t => t!.id),
      colorIds: colorItems.filter(Boolean).map(c => c!.id),
      categoryId: categoryItem ? categoryItem.id : undefined,
      styleId: styleItem ? styleItem.id : undefined,
      moodId: moodItem ? moodItem.id : undefined,
      confidence: analysisResult.confidence || 0.8,
      analysisModel: usedModel,
      analysisError: null
    };

    await updateImage(projectId, imageId, {
      status: 'analyzed',
      suggestedName,
      aiDescription: metadata.description,
      analyzedAt: now,
      metadata
    });

    return {
      imageId,
      suggestedName,
      metadata,
      success: true,
      usage: callUsage,
      model: usedModel
    };
  } catch (err: any) {
    const message = formatGoogleError(err);
    try {
      await updateImage(projectId, imageId, {
        status: 'error',
        metadata: {
          analysisError: message,
          analysisModel: usedModel
        }
      });
    } catch {
      // best-effort status write
    }
    return { imageId, error: message, success: false };
  }
}

export async function runAnalyzeWorker(params: AnalyzeWorkerParams): Promise<AnalyzeWorkerResult> {
  const { projectId, imageIds, jobId } = params;
  const genAI = getGenAI();

  if (!genAI) {
    await completeJob(jobId, { status: 'failed', statusMessage: 'Gemini API key not configured' });
    return {
      results: [],
      analyzed: 0,
      errors: imageIds.length,
      jobId,
      usage: emptyUsage(),
      costUsd: 0
    };
  }

  const counts = { success: 0, error: 0 };
  let totalUsage = emptyUsage();
  let lastModel = getDefaultModel();

  const results = await processConcurrently(
    imageIds,
    BATCH_CONCURRENCY.analyze,
    async (imageId) => {
      if (shouldStopJob(jobId)) {
        return { imageId, error: 'Cancelled', success: false };
      }

      const imageLookup = await getImage(projectId, imageId);
      const targetLabel =
        imageLookup.success && imageLookup.image
          ? (imageLookup.image.relativePath || imageLookup.image.currentName || imageId)
          : imageId;

      await updateJobProgress(jobId, {
        currentTarget: { name: targetLabel, status: 'running' }
      });

      const result = await analyzeSingleImage(projectId, imageId, genAI);

      if (result.usage) {
        totalUsage = addUsage(totalUsage, result.usage);
      }
      if (result.model) lastModel = result.model;

      if (result.success) {
        counts.success++;
        await updateJobProgress(jobId, {
          successCount: counts.success,
          currentTarget: {
            name: targetLabel,
            status: 'completed',
            data: {
              suggestedName: result.suggestedName,
              title: result.metadata?.title,
              imageId,
              tokens: result.usage?.total
            }
          }
        });
      } else if (result.error !== 'Cancelled') {
        counts.error++;
        await updateJobProgress(jobId, {
          errorCount: counts.error,
          currentTarget: { name: targetLabel, status: 'failed', error: result.error }
        });
      }

      return result;
    },
    {
      shouldCancel: () => shouldStopJob(jobId),
      onItemComplete: async (completed, total) => {
        await updateJobProgress(jobId, {
          processedItems: completed,
          successCount: counts.success,
          errorCount: counts.error,
          statusMessage: `Analyzing ${completed}/${total} (${BATCH_CONCURRENCY.analyze} parallel)`
        });
      }
    }
  );

  if (counts.success > 0) {
    await updateProjectStats(projectId, { analyzedCount: counts.success });
  }

  const costUsd = estimateCostUsd(totalUsage, lastModel);
  const job = await getJob(jobId);
  const projectName = job?.projectName || projectId;

  if (totalUsage.total > 0) {
    await recordJobUsage({
      projectId,
      projectName,
      jobId,
      operation: 'analyze',
      model: lastModel,
      usage: totalUsage,
      label: `Analyzed ${counts.success}/${imageIds.length} images`
    });
  }

  const status = shouldStopJob(jobId)
    ? 'failed'
    : counts.error === imageIds.length
      ? 'failed'
      : 'completed';

  const costNote =
    totalUsage.total > 0
      ? ` · ${totalUsage.total.toLocaleString()} tokens (~$${costUsd < 0.01 ? costUsd.toFixed(4) : costUsd.toFixed(2)})`
      : '';

  await completeJob(jobId, {
    status,
    statusMessage: shouldStopJob(jobId)
      ? `Analysis cancelled after ${counts.success} images${costNote}`
      : `Analyzed ${counts.success} images, ${counts.error} failed${costNote}`,
    usage: {
      ...totalUsage,
      costUsd,
      model: lastModel
    }
  });

  return {
    results,
    analyzed: counts.success,
    errors: counts.error,
    jobId,
    usage: totalUsage,
    costUsd
  };
}
