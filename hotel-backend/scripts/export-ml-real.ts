import 'dotenv/config';
import { mkdir, writeFile, rename } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../src/generated/prisma/client.js';
import { ML_EVENT_LIMIT, readMlEvents, readMlCatalog } from '../src/business/ml-data-source.js';

// Read-only export. Pseudonymous IDs are assigned per export. No PII or free text.
// Separate reads avoid a multi-query transaction on shared PostgreSQL poolers.
// Events use a fixed time cutoff; the catalog is read immediately afterward.
let stage = 'configuration';

function safeErrorCode(error: unknown): string {
  if (typeof error !== 'object' || error === null) return 'UNKNOWN';
  const e = error as { code?: unknown; errorCode?: unknown };
  for (const code of [e.code, e.errorCode]) {
    if (typeof code === 'string' && /^(?:P\d{4}|EACCES|EPERM|ENOENT|ENOSPC|ECONNREFUSED|ETIMEDOUT|ECONNRESET)$/.test(code)) return code;
  }
  return 'UNKNOWN';
}

function reportFailure(error: unknown) {
  const code = safeErrorCode(error);
  const hints: Record<string, string> = {
    P1000: 'Database authentication failed. Check the local backend .env.',
    P1001: 'Database unreachable. Check connectivity and Supabase project status.',
    P1002: 'Database connection timed out.',
    P1017: 'Database connection was closed.',
    P2021: 'A required table is missing. Check schema against the actual database.',
    P2022: 'A required column is missing. Check schema against the actual database.',
    P2024: 'Connection pool timeout.',
    P2028: 'Transaction API error.',
    P2034: 'Transaction conflict; retry the export.',
    P2037: 'Too many database connections.',
    EACCES: 'Cannot access output file.',
    EPERM: 'Output file may be locked or permissions are insufficient.',
    ENOSPC: 'Insufficient disk space.',
  };
  console.error(`Export failed: stage=${stage}; code=${code}`);
  if (stage === 'configuration' && !process.env.DATABASE_URL) console.error('DATABASE_URL is missing in hotel-backend/.env');
  else console.error(hints[code] ?? 'Share the stage and code for diagnosis; no database credentials are printed.');
  // Do not print raw error, SQL, metadata, connection URL or stack trace.
  process.exitCode = 1;
}
async function main() {
  if (!process.env.DATABASE_URL) throw new Error('Missing DATABASE_URL');
  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });
  try {
    const now = new Date();
    stage = 'read-interactions';
    console.log('[1/3] Reading customer interactions...');
    const rows = await readMlEvents(prisma, now);
    console.log(`Read ${rows.length} interaction rows.`);
    stage = 'read-hotel-catalog';
    console.log('[2/3] Reading eligible hotel catalog...');
    const hotels = await readMlCatalog(prisma);
    const catalogReadAt = new Date();
    console.log(`Read ${hotels.length} eligible hotels.`);
    stage = 'prepare-export';
    const ids = new Map<string, number>();
    const events = rows.slice(0, ML_EVENT_LIMIT).reverse().flatMap(row => {
      if (!row.userId || !row.hotelId) return [];
      if (!ids.has(row.userId)) ids.set(row.userId, ids.size + 1);
      return [{ user: ids.get(row.userId)!, hotel: row.hotelId, type: row.type, at: row.occurredAt.toISOString() }];
    });
    const catalog = hotels.filter(h => h.roomTypes.length > 0).map(h => ({ id: h.id, province: h.provinceCode, price: Number(h.roomTypes[0].basePrice), amenities: [...new Set(h.amenities.map(a => a.amenityId))].sort() }));
    stage = 'write-export';
    console.log('[3/3] Writing real-data export...');
    const path = resolve(process.argv[2] ?? '../hotel-ml/data/real-v3.json');
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path + '.tmp', JSON.stringify({ schemaVersion: 3, source: 'database', exportedAt: now.toISOString(), catalogReadAt: catalogReadAt.toISOString(), snapshotConsistency: 'separate-reads', truncated: rows.length > ML_EVENT_LIMIT, events, catalog }));
    await rename(path + '.tmp', path);
    console.log(`Exported ${events.length} events, ${ids.size} customers, ${new Set(events.map(e => e.hotel)).size} interacted hotels, ${catalog.length} candidate hotels. Truncated: ${rows.length > ML_EVENT_LIMIT}. ${path}`);
  } finally {
    try { await prisma.$disconnect(); }
    catch { console.warn('Warning: database disconnect failed.'); }
  }
}
main().catch(reportFailure);
