import type { Metadata, Viewport } from "next";
import { Instrument_Serif, DM_Sans, JetBrains_Mono } from "next/font/google";
import "./globals.css";

// Self-hosted at build time by next/font: no request to Google from the browser
const instrumentSerif = Instrument_Serif({
  weight: "400",
  style: ["normal", "italic"],
  subsets: ["latin"],
  display: "swap",
  variable: "--font-instrument-serif",
});

// Normal style only: nothing renders DM Sans italic (italic text uses Instrument Serif), and each
// style is a separate preloaded file (~40 KB) competing with the first paint.
const dmSans = DM_Sans({
  weight: ["300", "400", "500", "600", "700"],
  style: ["normal"],
  subsets: ["latin"],
  display: "swap",
  variable: "--font-dm-sans",
});

const jetbrainsMono = JetBrains_Mono({
  weight: ["400", "500"],
  subsets: ["latin"],
  display: "swap",
  variable: "--font-jetbrains-mono",
});

const SITE_URL = "https://tablestakes-sage.vercel.app";
const DESCRIPTION =
  "Practice tough conversations before they happen. Negotiate against AI opponents with different strategies, get scored, and improve your skills.";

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
    "Practice tough conversations before they happen. Negotiate against AI opponents with different strategies, get scored, and improve your skills.",
  metadataBase: new URL("https://tablestakes-sage.vercel.app"),
  openGraph: {
    title: "TableStakes — Practice Negotiations Against AI",
    description:
      "Practice tough conversations before they happen. Negotiate against AI opponents with different strategies, get scored, and improve your skills.",
    url: "https://tablestakes-sage.vercel.app",
    siteName: "TableStakes",
    type: "website",
    locale: "en_US",
  },
  twitter: {
    card: "summary_large_image",
    title: "TableStakes — Practice Negotiations Against AI",
    description:
      "Practice tough conversations before they happen. Negotiate against AI opponents with different strategies, get scored, and improve your skills.",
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
