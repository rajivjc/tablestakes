import { ImageResponse } from "next/og";
import { IconMark, loadIconFont } from "@/lib/ogCard";

export const size = { width: 32, height: 32 };
export const contentType = "image/png";

export default async function Icon() {
  return new ImageResponse(<IconMark size={size.width} />, { ...size, fonts: await loadIconFont() });
}
