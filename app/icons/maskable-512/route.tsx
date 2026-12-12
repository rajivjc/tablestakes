import { ImageResponse } from "next/og";
import { IconMark, loadIconFont } from "@/lib/ogCard";

// PWA icon for app/manifest.ts, prerendered at build time.
// Maskable: the glyph is scaled to 60% so it stays inside the OS safe zone (central 80% circle).
export const dynamic = "force-static";

export async function GET() {
  return new ImageResponse(<IconMark size={512} glyph={0.6} />, {
    width: 512,
    height: 512,
    fonts: await loadIconFont(),
  });
}
