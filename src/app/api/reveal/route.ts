import { NextRequest, NextResponse } from 'next/server';
import { spawn } from 'child_process';
import fs from 'fs/promises';
import path from 'path';

function runDetached(command: string, args: string[]): void {
  const child = spawn(command, args, {
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
    shell: false
  });
  child.on('error', (err) => {
    console.error('Reveal spawn error:', err);
  });
  child.unref();
}

/**
 * POST /api/reveal
 * Open Windows Explorer on a local file/folder.
 * Body: { path: string }
 */
export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const targetPath = typeof body.path === 'string' ? body.path.trim() : '';

    if (!targetPath) {
      return NextResponse.json({ error: 'path required' }, { status: 400 });
    }

    const normalized = path.win32.normalize(targetPath);

    let stats;
    try {
      stats = await fs.stat(normalized);
    } catch {
      return NextResponse.json(
        { error: `Path not found on disk: ${normalized}` },
        { status: 404 }
      );
    }

    const folder = stats.isDirectory() ? normalized : path.win32.dirname(normalized);

    if (process.platform === 'win32') {
      // PowerShell Start-Process runs in the user session (Node spawn of explorer is flaky).
      // Prefer /select on the file; fall back to opening the folder.
      const arg = stats.isFile()
        ? `/select,${normalized}`
        : folder;
      const escaped = arg.replace(/'/g, "''");
      const ps =
        `try { Start-Process -FilePath explorer.exe -ArgumentList @('${escaped}') } ` +
        `catch { Start-Process -FilePath explorer.exe -ArgumentList @('${folder.replace(/'/g, "''")}') }`;
      runDetached('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', ps]);
    } else if (process.platform === 'darwin') {
      runDetached('open', stats.isFile() ? ['-R', normalized] : [normalized]);
    } else {
      runDetached('xdg-open', [folder]);
    }

    console.log(`📂 Revealed folder=${folder} file=${stats.isFile() ? normalized : ''}`);
    return NextResponse.json({
      success: true,
      path: normalized,
      folder
    });
  } catch (error: any) {
    console.error('Reveal path error:', error);
    return NextResponse.json(
      { error: error.message || 'Failed to open folder' },
      { status: 500 }
    );
  }
}
