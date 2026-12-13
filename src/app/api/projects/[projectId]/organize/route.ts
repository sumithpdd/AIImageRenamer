import { NextRequest, NextResponse } from 'next/server';
import { initFirebase } from '@/lib/firebase';
import { createJob, startJob, completeJob } from '@/lib/jobs';
import { getProject } from '@/lib/services/project.service';
import { runOrganizeWorker } from '@/lib/workers/organize.worker';

function isAsyncMode(request: NextRequest): boolean {
  return request.nextUrl.searchParams.get('async') !== 'false';
}

// POST /api/projects/[projectId]/organize
// Move images into category / relationship folders and optionally mark junk as to-delete
export async function POST(
  request: NextRequest,
  { params }: { params: { projectId: string } }
) {
  console.log('📂 Starting folder organize…');

  let job = null;

  try {
    await initFirebase();
    const { projectId } = params;

    let body: { markToDelete?: boolean; dryRun?: boolean } = {};
    try {
      body = await request.json();
    } catch {
      body = {};
    }

    const projectResult = await getProject(projectId);
    if (!projectResult.success || !projectResult.project) {
      return NextResponse.json({ error: projectResult.error || 'Project not found' }, { status: 404 });
    }

    const project = projectResult.project;
    const asyncMode = isAsyncMode(request);
    const markToDelete = body.markToDelete !== false;
    const dryRun = body.dryRun === true;

    job = await createJob({
      projectId,
      projectName: project.name,
      type: 'organize',
      totalItems: project.imageCount || 0,
      config: { markToDelete, dryRun, async: asyncMode }
    });
    await startJob(job.id);

    const workerParams = {
      projectId,
      projectName: project.name,
      folderPath: project.folderPath,
      jobId: job.id,
      markToDelete,
      dryRun
    };

    if (asyncMode) {
      void runOrganizeWorker(workerParams).catch(async (error: any) => {
        console.error('❌ Background organize error:', error);
        await completeJob(job!.id, {
          status: 'failed',
          statusMessage: `Organize failed: ${error.message}`
        });
      });

      return NextResponse.json(
        {
          accepted: true,
          jobId: job.id,
          status: 'running',
          message: dryRun
            ? 'Dry-run organize started in background'
            : 'Organizing images into category folders…'
        },
        { status: 202 }
      );
    }

    const result = await runOrganizeWorker(workerParams);
    return NextResponse.json({ success: true, ...result });
  } catch (error: any) {
    console.error('❌ Organize error:', error);
    if (job) {
      await completeJob(job.id, {
        status: 'failed',
        statusMessage: `Organize failed: ${error.message}`
      });
    }
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
