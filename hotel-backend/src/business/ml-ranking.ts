import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Logger } from '@nestjs/common';

import type { V3Config } from './ml-v3-score.js';

type Event = { hotelId: string | null; type: string };
type Model = { version: string; dimensions: number; items: Record<string, number[]>; v3?: V3Config };
const logger = new Logger('RecommendationML');
let cached: Model | null | undefined;

export function resetRankingModelCache(): void { cached = undefined; }

export function parseRankingModel(raw: Record<string, any>): Model {
    const isV3 = raw.schemaVersion === 3;
    if ((!isV3 && raw.schemaVersion !== 1) || raw.source !== 'database' || raw.algorithm !== 'implicit-svd' ||
        typeof raw.version !== 'string' || !(isV3 ? /^hybrid-svd-v3-[a-f0-9]{12}$/ : /^hybrid-svd-v1-[a-f0-9]{12}$/).test(raw.version) ||
        !Number.isInteger(raw.dimensions) || raw.dimensions < 2 || raw.dimensions > 64 ||
        !raw.items || typeof raw.items !== 'object' || Array.isArray(raw.items)) throw new Error('Invalid or synthetic model');
    const entries = Object.entries(raw.items);
    if (entries.length < 3 || entries.length > 100000 || !entries.every(([id, v]) =>
      /^[0-9a-f-]{36}$/i.test(id) && Array.isArray(v) && v.length === raw.dimensions &&
      v.every(x => typeof x === 'number' && Number.isFinite(x) && Math.abs(x) <= 1.000001) &&
      Math.abs(Math.hypot(...v) - 1) < 0.001)) throw new Error('Invalid item vectors');
    let v3: V3Config | undefined;
    if (isV3) {
      if (typeof raw.alpha !== 'number' || !Number.isFinite(raw.alpha) || raw.alpha < 0 || raw.alpha > 1 ||
          !raw.catalog || typeof raw.catalog !== 'object' || Array.isArray(raw.catalog)) throw new Error('Invalid V3 config');
      const catalog = Object.entries(raw.catalog);
      if (catalog.length < 3 || catalog.length > 300 || !catalog.every(([id, f]) => {
        const h = f as Record<string, unknown> | null;
        return /^[0-9a-f-]{36}$/i.test(id) && h && typeof h.province === 'string' && h.province.length > 0 &&
          typeof h.price === 'number' && Number.isFinite(h.price) && h.price >= 0 && Array.isArray(h.amenities) &&
          h.amenities.every(a => typeof a === 'string');
      })) throw new Error('Invalid catalog');
      v3 = { alpha: raw.alpha, catalog: raw.catalog };
    }
    return { version: raw.version, dimensions: raw.dimensions, items: raw.items, v3 };

}

export function loadRankingModel(): Model | null {
  if (process.env.ML_ENABLED !== 'true') return null;
  if (cached !== undefined) return cached;
  try {
    const raw = JSON.parse(readFileSync(resolve(process.env.ML_MODEL_PATH || 'ml-model/model.json'), 'utf8'));
    cached = parseRankingModel(raw);
    const entries = Object.entries(cached.items);
    logger.log(`Loaded ${cached.version}: ${entries.length} hotels`);
    return cached;
  } catch {
    logger.warn('ML model missing or invalid; using existing rule-based recommendations. Restart after training.');
    cached = null;
    return null;
  }
}

// Events must be sorted oldest first, as in training.
export function eventProfile(events: Event[]): Map<string, number> {
  const rows = new Map<string, [number, number, number]>();
  for (const e of events) {
    if (!e.hotelId) continue;
    const v = rows.get(e.hotelId) ?? [0, 0, 0];
    if (e.type === 'VIEW' || e.type === 'CLICK') v[0] = Math.min(3, v[0] + (e.type === 'VIEW' ? .25 : .4));
    else if (e.type === 'FAVORITE' || e.type === 'UNFAVORITE') v[1] = e.type === 'FAVORITE' ? 5 : 0;
    else if (e.type === 'BOOKING' || e.type === 'REVIEW') v[2] = Math.min(30, v[2] + (e.type === 'BOOKING' ? 6 : 2));
    rows.set(e.hotelId, v);
  }
  return new Map([...rows].map(([id, v]) => [id, v[0] + v[1] + v[2]] as const).filter(([, w]) => w > 0));
}

export function buildMlProfile(model: Model, weights: Map<string, number>): number[] | null {
  const profile = Array<number>(model.dimensions).fill(0);
  for (const [id, weight] of weights) {
    const vector = model.items[id];
    if (!vector || !Number.isFinite(weight) || weight <= 0) continue;
    for (let j = 0; j < profile.length; j++) profile[j] += Math.log1p(weight) * vector[j];
  }
  const norm = Math.hypot(...profile);
  return norm > 1e-10 ? profile.map(x => x / norm) : null;
}

export function similarity(model: Model, profile: number[], hotelId: string): number | null {
  const vector = model.items[hotelId];
  if (!vector) return null;
  return Math.max(-1, Math.min(1, vector.reduce((sum, x, j) => sum + x * profile[j], 0)));
}
