// The app's home-screen icons (REQ-023 #4/#5): the logo on a white rounded tile, on the brand navy, full bleed.
// Drawn by src/app/icons/[size]/route.tsx; listed in src/app/manifest.ts and metadata.icons.apple.

export const BRAND_NAVY = "#2b2f6b";

export interface AppIcon {
  /** The URL segment: /icons/<name> */
  name: string;
  size: number;
  purpose: "any" | "maskable";
  /** The white tile's side as a share of the icon's side */
  tile: number;
}

export const APP_ICONS: AppIcon[] = [
  { name: "180", size: 180, purpose: "any", tile: 0.62 },
  { name: "192", size: 192, purpose: "any", tile: 0.62 },
  { name: "512", size: 512, purpose: "any", tile: 0.62 },
  // Maskable: the whole tile (corners included) inside the central safe circle of radius 40% of the side.
  { name: "maskable-512", size: 512, purpose: "maskable", tile: 0.54 },
];

export function appIcon(name: string): AppIcon | null {
  return APP_ICONS.find((i) => i.name === name) ?? null;
}

/** Half the tile's diagonal, as a share of the icon's side: the farthest point of the tile from the centre. */
export function tileReach(tile: number): number {
  return (tile * Math.SQRT2) / 2;
}
