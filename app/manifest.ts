import type { MetadataRoute } from "next";

// Web app manifest, served at /manifest.webmanifest. No service worker by design (see docs/STATUS.md).
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/",
    name: "TableStakes",
    short_name: "TableStakes",
    description:
      "Rehearse the client conversation before it happens. Renewals, fee pushback and objections against an AI client, with a scored review after six exchanges.",
    start_url: "/",
    scope: "/",
    display: "standalone",
    background_color: "#0a0a0c",
    theme_color: "#0a0a0c",
    lang: "en",
    icons: [
      { src: "/icons/192", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/512", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icons/maskable-512", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
