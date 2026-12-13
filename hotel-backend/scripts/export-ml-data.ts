import 'dotenv/config';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../src/generated/prisma/client.js';

// Read only. No emails, names, phones, session IDs or free-text metadata exported.
async function main() {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error('DATABASE_URL is missing in hotel-backend/.env');
  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
  try {
    const cutoff = new Date(Date.now() - 180 * 86400000);
    const rows = await prisma.userInteraction.findMany({
      where: { hotelId: { not: null }, user: { is: { role: 'CUSTOMER', status: 'ACTIVE', recommendationsEnabled: true } },
        occurredAt: { gte: cutoff }, type: { in: ['VIEW', 'CLICK', 'FAVORITE', 'UNFAVORITE', 'BOOKING', 'REVIEW'] } },
      orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }], take: 100001,
      select: { userId: true, hotelId: true, type: true, occurredAt: true },
    });
    const truncated = rows.length > 100000;
    const ids = new Map<string, number>();
    const events = rows.slice(0, 100000).reverse().flatMap(row => {
      if (!row.userId || !row.hotelId) return [];
      if (!ids.has(row.userId)) ids.set(row.userId, ids.size + 1);
      return [{ user: ids.get(row.userId)!, hotel: row.hotelId, type: row.type, at: row.occurredAt.toISOString() }];
    });
    const target = resolve(process.argv[2] ?? '../hotel-ml/data/interactions.json');
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, JSON.stringify({ schemaVersion: 1, source: 'database', exportedAt: new Date().toISOString(), truncated, events }));
    console.log(`Exported ${events.length} events, ${ids.size} users, ${new Set(events.map(e => e.hotel)).size} hotels. ${truncated ? 'Capped at latest 100000 events. ' : ''}${target}`);
  } finally { await prisma.$disconnect(); }
}
main().catch(e => { console.error('Export failed:', e instanceof Error ? e.name : 'Error'); process.exitCode = 1; });
