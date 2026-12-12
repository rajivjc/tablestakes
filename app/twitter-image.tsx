import { ImageResponse } from "next/og";
import { OgCard, OG_ALT, OG_SIZE, loadOgFonts } from "@/lib/ogCard";

export const alt = OG_ALT;
export const size = OG_SIZE;
export const contentType = "image/png";

// Same card as /opengraph-image
export default async function TwitterImage() {
  return new ImageResponse(<OgCard />, { ...size, fonts: await loadOgFonts() });
}
