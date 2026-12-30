import fs from 'node:fs/promises';
import path from 'node:path';

export async function GET(): Promise<Response> {
  try {
    const dataDir = path.join(process.cwd(), 'data');
    const [eventsRaw, proseText] = await Promise.all([
      fs.readFile(path.join(dataDir, 'events.json'), 'utf-8'),
      fs.readFile(path.join(dataDir, 'night-logs.md'), 'utf-8'),
    ]);
    const parsed = JSON.parse(eventsRaw);
    return Response.json({
      hotel: parsed.hotel,
      events: parsed.events,
      proseText,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Failed to load sample data';
    return Response.json({ error: msg }, { status: 500 });
  }
}
