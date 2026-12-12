import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import "./globals.css";

// Fonts are vendored in app/fonts (OFL; see app/fonts/OFL.txt): the latin subsets Google Fonts
// serves, byte-identical to what next/font/google used to download at build time. Bundling them
// means a build never depends on reaching Google. No request to Google from the browser either.
const instrumentSerif = localFont({
  src: [
    { path: "./fonts/instrumentserif-latin.woff2", weight: "400", style: "normal" },
    { path: "./fonts/instrumentserif-italic-latin.woff2", weight: "400", style: "italic" },
  ],
  display: "swap",
  variable: "--font-instrument-serif",
  adjustFontFallback: "Times New Roman",
});

// Variable font, weights 300-700, normal style only: nothing renders DM Sans italic (italic text
// uses Instrument Serif).
const dmSans = localFont({
  src: "./fonts/dmsans-latin.woff2",
  weight: "300 700",
  style: "normal",
  display: "swap",
  variable: "--font-dm-sans",
  adjustFontFallback: "Arial",
});

// Variable font, weights 400-500.
const jetbrainsMono = localFont({
  src: "./fonts/jetbrainsmono-latin.woff2",
  weight: "400 500",
  style: "normal",
  display: "swap",
  variable: "--font-jetbrains-mono",
  adjustFontFallback: "Arial",
});

const SITE_URL = "https://tablestakes-sage.vercel.app";
const DESCRIPTION =
  "Rehearse the client conversation before it happens. Renewals, fee pushback and objections against an AI client, with a scored review after six exchanges.";

const jsonLd = {
  "@context": "https://schema.org",
  "@type": "WebApplication",
  name: "TableStakes",
  url: SITE_URL,
  applicationCategory: "EducationalApplication",
  description: DESCRIPTION,
};

export const metadata: Metadata = {
  title: "TableStakes — Practice Negotiations Against AI",
  description:
    "Rehearse the client conversation before it happens. Renewals, fee pushback and objections against an AI client, with a scored review after six exchanges.",
  metadataBase: new URL("https://tablestakes-sage.vercel.app"),
  openGraph: {
    title: "TableStakes — Practice Negotiations Against AI",
    description:
      "Rehearse the client conversation before it happens. Renewals, fee pushback and objections against an AI client, with a scored review after six exchanges.",
    url: "https://tablestakes-sage.vercel.app",
    siteName: "TableStakes",
    type: "website",
    locale: "en_US",
  },
  twitter: {
    card: "summary_large_image",
    title: "TableStakes — Practice Negotiations Against AI",
    description:
      "Rehearse the client conversation before it happens. Renewals, fee pushback and objections against an AI client, with a scored review after six exchanges.",
  },
  robots: {
    index: true,
    follow: true,
  },
  // Home-screen launch on iOS; the icon itself comes from app/apple-icon.tsx
  appleWebApp: {
    capable: true,
    statusBarStyle: "black-translucent",
    title: "TableStakes",
  },
};

export const viewport: Viewport = {
  themeColor: "#0a0a0c",
  viewportFit: "cover",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html
      lang="en"
      className={`${instrumentSerif.variable} ${dmSans.variable} ${jetbrainsMono.variable}`}
    >
      <body className="antialiased font-body">
        <script
          type="application/ld+json"
          // Static object defined above; no user input
          dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
        />
        {children}
      </body>
    </html>
  );
}
