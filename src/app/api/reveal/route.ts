import { NextRequest, NextResponse } from 'next/server';
import { execFile, spawn } from 'child_process';
import { promisify } from 'util';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';

const execFileAsync = promisify(execFile);

/**
 * POST /api/reveal
 * Open the local folder (and select the file when possible) in Windows Explorer.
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
    const methods: string[] = [];

    if (process.platform === 'win32') {
      // 1) Most reliable: open the folder via shell file-protocol handler
      try {
        await execFileAsync('rundll32.exe', ['url.dll,FileProtocolHandler', folder], {
          windowsHide: true,
          timeout: 8000
        });
        methods.push('rundll32-folder');
      } catch (e: any) {
        console.warn('rundll32 open failed:', e?.message || e);
      }

      // 2) Try to select the file (best-effort; may no-op on some setups)
      if (stats.isFile()) {
        try {
          // Write a tiny .cmd — more reliable than nested quoting from Node
          const cmdPath = path.join(os.tmpdir(), `ai-renamer-reveal-${Date.now()}.cmd`);
          const cmdBody =
            `@echo off\r\n` +
            `explorer.exe /select,"${normalized}"\r\n` +
            `del "%~f0"\r\n`;
          await fs.writeFile(cmdPath, cmdBody, 'utf8');
          spawn('cmd.exe', ['/c', cmdPath], {
            detached: true,
            stdio: 'ignore',
            windowsHide: true
          }).unref();
          methods.push('cmd-select');
        } catch (e: any) {
          console.warn('explorer select failed:', e?.message || e);
        }
      }

      // 3) Copy path to clipboard so the user can paste into Explorer if UI is blocked
      try {
        const clip = stats.isFile() ? normalized : folder;
        await execFileAsync(
          'powershell.exe',
          [
            '-NoProfile',
            '-ExecutionPolicy',
            'Bypass',
            '-Command',
            `Set-Clipboard -Value '${clip.replace(/'/g, "''")}'`
          ],
          { windowsHide: true, timeout: 8000 }
        );
        methods.push('clipboard');
      } catch (e: any) {
        console.warn('clipboard copy failed:', e?.message || e);
      }
    } else if (process.platform === 'darwin') {
      await execFileAsync('open', stats.isFile() ? ['-R', normalized] : [folder]);
      methods.push('open');
    } else {
      await execFileAsync('xdg-open', [folder]);
      methods.push('xdg-open');
    }

    if (methods.length === 0) {
      return NextResponse.json(
        { error: `Could not open folder. Path: ${folder}` },
        { status: 500 }
      );
    }

    console.log(`📂 Revealed ${folder} via ${methods.join('+')}`);
    return NextResponse.json({
      success: true,
      path: normalized,
      folder,
      methods,
      copiedToClipboard: methods.includes('clipboard')
    });
  } catch (error: any) {
    console.error('Reveal path error:', error);
    return NextResponse.json(
      { error: error.message || 'Failed to open folder' },
      { status: 500 }
    );
  }
}
