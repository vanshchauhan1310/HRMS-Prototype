/** Distance in metres between two points (haversine). */
export function distanceM(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6_371_000;
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(lat2 - lat1);
  const dLng = rad(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
}

export interface FenceCheck {
  inside: boolean;
  distanceM: number;
}

export function checkFence(site: { lat: number; lng: number; radiusM: number }, at: { lat: number; lng: number }): FenceCheck {
  const d = Math.round(distanceM(site.lat, site.lng, at.lat, at.lng));
  return { inside: d <= site.radiusM, distanceM: d };
}
