import { NextRequest, NextResponse } from 'next/server';
import { listUsageEvents, summarizeEvents } from '@/lib/services/usage.service';

export const dynamic = 'force-dynamic';

/**
 * GET /api/usage?projectId=&limit=
 * Token usage history + estimated spend summary.
 */
export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const projectId = searchParams.get('projectId') || undefined;
    const limit = Math.min(Number(searchParams.get('limit') || 100), 500);

    const events = await listUsageEvents({ projectId, limit });
    const summary = summarizeEvents(events);

    return NextResponse.json({
      success: true,
      summary,
      events
    });
  } catch (error: any) {
    console.error('Usage API error:', error);
    return NextResponse.json(
      { success: false, error: error?.message || 'Failed to load usage' },
      { status: 500 }
    );
  }
}
