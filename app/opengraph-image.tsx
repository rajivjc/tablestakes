import { ImageResponse } from "next/og";
import { OgCard, OG_ALT, OG_SIZE, loadOgFonts } from "@/lib/ogCard";

export const alt = OG_ALT;
export const size = OG_SIZE;
export const contentType = "image/png";

export default async function OGImage() {
  return new ImageResponse(<OgCard />, { ...size, fonts: await loadOgFonts() });
}
