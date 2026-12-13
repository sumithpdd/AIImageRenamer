import { NextRequest, NextResponse } from 'next/server';
import { execFile } from 'child_process';
import { promisify } from 'util';
import fs from 'fs/promises';
import path from 'path';

const execFileAsync = promisify(execFile);

/**
 * POST /api/reveal
 * Open Windows Explorer (or OS file manager) focused on a local file/folder.
 * Body: { path: string }
 */
export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const targetPath = typeof body.path === 'string' ? body.path.trim() : '';

    if (!targetPath) {
      return NextResponse.json({ error: 'path required' }, { status: 400 });
    }

    const normalized = path.normalize(targetPath);

    let stats;
    try {
      stats = await fs.stat(normalized);
    } catch {
      return NextResponse.json({ error: 'Path not found on disk' }, { status: 404 });
    }

    if (process.platform === 'win32') {
      // /select highlights the file; cmd handles quoted paths with spaces
      if (stats.isFile()) {
        await execFileAsync('cmd.exe', ['/c', 'explorer', `/select,"${normalized}"`]);
      } else {
        await execFileAsync('cmd.exe', ['/c', 'explorer', `"${normalized}"`]);
      }
    } else if (process.platform === 'darwin') {
      if (stats.isFile()) {
        await execFileAsync('open', ['-R', normalized]);
      } else {
        await execFileAsync('open', [normalized]);
      }
    } else {
      const dir = stats.isDirectory() ? normalized : path.dirname(normalized);
      await execFileAsync('xdg-open', [dir]);
    }

    return NextResponse.json({ success: true, path: normalized });
  } catch (error: any) {
    // explorer.exe often exits non-zero even when it opens successfully
    if (process.platform === 'win32' && String(error?.message || '').includes('explorer')) {
      return NextResponse.json({ success: true });
    }
    console.error('Reveal path error:', error);
    return NextResponse.json({ error: error.message || 'Failed to open folder' }, { status: 500 });
  }
}
