import { ImageResponse } from "next/og";
import { IconMark, loadIconFont } from "@/lib/ogCard";

// PWA icon for app/manifest.ts, prerendered at build time.
export const dynamic = "force-static";

export async function GET() {
  return new ImageResponse(<IconMark size={192} glyph={0.9} />, {
    width: 192,
    height: 192,
    fonts: await loadIconFont(),
  });
}
