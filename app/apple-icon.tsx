import { ImageResponse } from "next/og";
import { IconMark, loadIconFont } from "@/lib/ogCard";

export const size = { width: 180, height: 180 };
export const contentType = "image/png";

export default async function AppleIcon() {
  return new ImageResponse(<IconMark size={size.width} />, { ...size, fonts: await loadIconFont() });
}
