import { NextRequest, NextResponse } from 'next/server';
import { initFirebase } from '@/lib/firebase';
import { batchUpdateImageMetadata, MetadataPatch } from '@/lib/services/metadata.service';

/**
 * POST /api/projects/[projectId]/images/batch-update
 * Spreadsheet-style batch metadata save.
 * Body: { updates: MetadataPatch[] }
 */
export async function POST(
  request: NextRequest,
  { params }: { params: { projectId: string } }
) {
  try {
    await initFirebase();
    const { projectId } = params;
    const body = await request.json();
    const updates = Array.isArray(body.updates) ? (body.updates as MetadataPatch[]) : [];

    if (updates.length === 0) {
      return NextResponse.json({ error: 'updates array required' }, { status: 400 });
    }
    if (updates.length > 500) {
      return NextResponse.json({ error: 'Max 500 rows per save' }, { status: 400 });
    }

    const result = await batchUpdateImageMetadata(projectId, updates);
    return NextResponse.json(result);
  } catch (error: any) {
    console.error('Batch metadata update error:', error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
