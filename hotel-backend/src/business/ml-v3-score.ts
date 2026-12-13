// V3 ranking kernel. Keep formulas synchronized with real_experiment.py.
export type HotelFeature = { province: string; price: number; amenities: string[] };
export type V3Config = { alpha: number; catalog: Record<string, HotelFeature> };
type ProfileEntry = { feature: HotelFeature; weight: number };
export function buildContentProfile(config: V3Config, weights: Map<string, number>): ProfileEntry[] {
  return [...weights].filter(([id,w]) => config.catalog[id] && Number.isFinite(w) && w > 0)
    .sort((a,b) => b[1]-a[1] || (a[0]<b[0]?-1:a[0]>b[0]?1:0)).slice(0,100)
    .map(([id,w]) => ({ feature: config.catalog[id], weight: Math.log1p(w) }));
}
function pair(a: HotelFeature, b: HotelFeature): number {
  const x = new Set(a.amenities), y = new Set(b.amenities);
  const union = new Set([...x,...y]).size;
  const overlap = [...x].filter(i => y.has(i)).length;
  const price = Math.exp(-Math.abs(Math.log(Math.max(1,a.price)/Math.max(1,b.price))));
  return .45 * Number(a.province === b.province) + .30 * price + .25 * (union ? overlap/union : 0);
}
export function contentScore(config: V3Config, profile: ProfileEntry[], id: string): number | null {
  const target = config.catalog[id];
  if (!target || !profile.length) return null;
  return profile.reduce((s,p) => s+p.weight*pair(p.feature,target),0) / profile.reduce((s,p)=>s+p.weight,0);
}
export function hybridScore(content: number, learned: number | null, alpha: number): number {
  if (learned === null) return content;
  return (1-alpha)*content + alpha*(Math.max(-1,Math.min(1,learned))+1)/2;
}
