import { NextRequest, NextResponse } from 'next/server';
import { initFirebase } from '@/lib/firebase';
import { deleteImage } from '@/lib/services/image.service';
import { getProject } from '@/lib/services/project.service';

/**
 * POST /api/projects/[projectId]/images/remove
 * Body: { imageId: string, deleteFile?: boolean, deleteFromCloud?: boolean }
 *
 * Prefer this over DELETE .../images/[imageId] because many image IDs end in
 * ".jpg"/".png" and Next can treat those URLs as static assets.
 */
export async function POST(
  request: NextRequest,
  { params }: { params: { projectId: string } }
) {
  try {
    await initFirebase();
    const { projectId } = params;
    const body = await request.json();
    const imageId = typeof body.imageId === 'string' ? body.imageId : '';
    const deleteFromDisk = body.deleteFile !== false;
    const deleteFromCloud = body.deleteFromCloud !== false;

    if (!imageId) {
      return NextResponse.json({ error: 'imageId required' }, { status: 400 });
    }

    const projectResult = await getProject(projectId);
    const projectName = projectResult.project?.name || 'unknown';

    const result = await deleteImage(
      projectId,
      imageId,
      projectName,
      deleteFromDisk,
      deleteFromCloud
    );

    if (!result.success) {
      return NextResponse.json({ error: result.error || 'Delete failed' }, { status: 500 });
    }

    console.log(
      `🗑️ Image removed: ${imageId}` +
        (deleteFromDisk ? ' (disk)' : '') +
        (deleteFromCloud ? ' (cloud)' : '')
    );
    return NextResponse.json({ success: true, imageId, deletedFromDisk: deleteFromDisk });
  } catch (error: any) {
    console.error('Remove image error:', error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
