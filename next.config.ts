import type { NextConfig } from "next";

// Next needs eval() only in development (React Refresh, source maps). Production omits it.
const isDev = process.env.NODE_ENV !== "production";

const nextConfig: NextConfig = {
  // Dev server only: allow the local smoke scripts and browsers that use 127.0.0.1 to load
  // /_next/* assets (Next 16 will require this to be explicit). No effect on production.
  allowedDevOrigins: ["127.0.0.1", "localhost"],
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: [
          {
            key: "Content-Security-Policy",
            value: [
              "default-src 'self'",
              `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ""}`,
              "style-src 'self' 'unsafe-inline'",
              "font-src 'self'",
              "img-src 'self' data: blob:",
              // The browser only calls /api/negotiate; the Anthropic SDK runs server-side
              "connect-src 'self'",
              "frame-ancestors 'none'",
              "base-uri 'self'",
              "form-action 'self'",
            ].join("; "),
          },
          {
            key: "X-Content-Type-Options",
            value: "nosniff",
          },
          {
            key: "X-Frame-Options",
            value: "DENY",
          },
          {
            key: "X-XSS-Protection",
            value: "1; mode=block",
          },
          {
            key: "Referrer-Policy",
            value: "strict-origin-when-cross-origin",
          },
          {
            key: "Permissions-Policy",
            // The microphone is allowed for this site only (voice input, transcribed by the browser);
            // camera and location stay off
            value: "camera=(), microphone=(self), geolocation=()",
          },
        ],
      },
    ];
  },
};

export default nextConfig;
