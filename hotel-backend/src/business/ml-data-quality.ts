// Mirrors the V3 Python profile/split/target eligibility without fitting SVD.
// Pure functions; no database writes and no user-level information returned.
export type MlQualityEvent = { user: string; hotel: string; type: string; at: number };
export const ML_MIN_USERS = 10;
export const ML_K = 5;
type Profiles = Map<string, Map<string, number>>;
function profiles(events: readonly MlQualityEvent[], cap = false): Profiles {
  const pairs = new Map<string, Map<string, [number, number, number]>>();
  const counts = new Map<string, number>();
  const selected: MlQualityEvent[] = [];
  if (cap) {
    for (let i = events.length - 1; i >= 0; i--) {
      const e = events[i]; const n = counts.get(e.user) ?? 0;
      if (n < 10000) { selected.push(e); counts.set(e.user, n + 1); }
    }
    selected.reverse();
  }
  for (const e of cap ? selected : events) {
    if (!pairs.has(e.user)) pairs.set(e.user, new Map());
    const row = pairs.get(e.user)!;
    const w = row.get(e.hotel) ?? [0, 0, 0];
    if (e.type === 'VIEW' || e.type === 'CLICK') w[0] = Math.min(3, w[0] + (e.type === 'VIEW' ? .25 : .4));
    else if (e.type === 'FAVORITE' || e.type === 'UNFAVORITE') w[1] = e.type === 'FAVORITE' ? 5 : 0;
    else if (e.type === 'BOOKING' || e.type === 'REVIEW') w[2] = Math.min(30, w[2] + (e.type === 'BOOKING' ? 6 : 2));
    row.set(e.hotel, w);
  }
  const out: Profiles = new Map();
  for (const [user, row] of pairs) {
    const weights = new Map<string, number>();
    for (const [hotel, w] of row) { const sum = w[0] + w[1] + w[2]; if (sum > 0) weights.set(hotel, sum); }
    if (weights.size) out.set(user, weights);
  }
  return out;
}
function fitStats(events: readonly MlQualityEvent[]) {
  const p = profiles(events); const hotels = new Set<string>(); let pairs = 0;
  for (const row of p.values()) { pairs += row.size; for (const h of row.keys()) hotels.add(h); }
  return { users: p.size, hotels: hotels.size, pairs, meetsMinimum: p.size >= 3 && hotels.size >= 3 && pairs >= 6 };
}
function holdout(history: MlQualityEvent[], events: MlQualityEvent[], catalog: Set<string>) {
  const p = profiles(history, true); const target = new Map<string, Map<string, { strong: boolean; favorite: boolean }>>();
  for (const e of events) {
    if (!target.has(e.user)) target.set(e.user, new Map());
    const row = target.get(e.user)!; const state = row.get(e.hotel) ?? { strong: false, favorite: false };
    if (e.type === 'BOOKING' || e.type === 'REVIEW') state.strong = true;
    if (e.type === 'FAVORITE' || e.type === 'UNFAVORITE') state.favorite = e.type === 'FAVORITE';
    row.set(e.hotel, state);
  }
  let outsideCatalogPairs = 0, seenPairs = 0, targetPairs = 0;
  const coldUsers = new Set<string>(); let users = 0;
  for (const [u, row] of target) {
    const hist = p.get(u); const warm = !!hist && [...hist.keys()].some(h => catalog.has(h)); let eligible = false;
    for (const [h, s] of row) {
      if (!s.strong && !s.favorite) continue;
      if (!catalog.has(h)) outsideCatalogPairs++;
      else if (hist?.has(h)) seenPairs++;
      else if (!warm) coldUsers.add(u);
      else { targetPairs++; eligible = true; }
    }
    if (eligible) users++;
  }
  return { events: events.length, users, targetPairs, outsideCatalogPairs, seenPairs, coldUsers: coldUsers.size };
}
export function analyzeMlData(events: readonly MlQualityEvent[], catalog: Set<string>) {
  // Stable sort preserves ascending event-ID order at timestamp ties from export.
  const sorted = [...events].sort((a,b) => a.at - b.at);
  const a = sorted.length >= 3 ? sorted[Math.floor(sorted.length * .70)].at : null;
  const b = sorted.length >= 3 ? sorted[Math.floor(sorted.length * .85)].at : null;
  const train = a === null ? sorted : sorted.filter(e => e.at < a);
  const val = a === null || b === null ? [] : sorted.filter(e => e.at >= a && e.at < b);
  const test = b === null ? [] : sorted.filter(e => e.at >= b);
  const trainVal = [...train, ...val];
  const all = fitStats(sorted); const trainFit = fitStats(train); const refit = fitStats(trainVal);
  const validation = holdout(train, val, catalog); const testing = holdout(trainVal, test, catalog);
  const eventCounts: Record<string, number> = {VIEW:0, CLICK:0, FAVORITE:0, UNFAVORITE:0, BOOKING:0, REVIEW:0};
  const daily = new Map<string, number>(); let outsideCatalogEvents = 0;
  for (const e of sorted) {
    if (Object.prototype.hasOwnProperty.call(eventCounts,e.type)) eventCounts[e.type]++;
    const date = new Date(e.at + 7 * 3600000).toISOString().slice(0,10);
    daily.set(date,(daily.get(date) ?? 0)+1);
    if (!catalog.has(e.hotel)) outsideCatalogEvents++;
  }
  const checks = [
    { key: 'catalog', actual: catalog.size, minimum: ML_K, passed: catalog.size >= ML_K },
    { key: 'partitions', actual: [train,val,test].filter(p=>p.length>0).length, minimum: 3, passed: !!(train.length && val.length && test.length) },
    ...([['train',trainFit],['refit',refit],['full',all]] as const).flatMap(([key,v]) => {
      return [{key:`${key}_users`,actual:v.users,minimum:3,passed:v.users>=3},{key:`${key}_hotels`,actual:v.hotels,minimum:3,passed:v.hotels>=3},{key:`${key}_pairs`,actual:v.pairs,minimum:6,passed:v.pairs>=6}];
    }),
    { key: 'validation', actual: validation.users, minimum: ML_MIN_USERS, passed: validation.users >= ML_MIN_USERS },
    { key: 'test', actual: testing.users, minimum: ML_MIN_USERS, passed: testing.users >= ML_MIN_USERS },
  ];
  return { totalEvents: sorted.length, users: new Set(sorted.map(e=>e.user)).size, interactedHotels:new Set(sorted.map(e=>e.hotel)).size,
    positivePairs:all.pairs, eventCounts, outsideCatalogEvents, daily: [...daily].sort(([a],[b])=>a.localeCompare(b)).map(([date,count])=>({date,count})),
    trainEvents:train.length, validation, test:testing, cutoff:a===null?null:new Date(a).toISOString(), testCutoff:b===null?null:new Date(b).toISOString(),
    trainFit, refit, fullFit:all, checks, ready:checks.every(c=>c.passed) };
}
