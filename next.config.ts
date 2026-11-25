import type { NextConfig } from "next";
// import path from "path";

const nextConfig: NextConfig = {
  poweredByHeader: false,
  // Always put page metadata in <head> (not streamed after the body) so every client and crawler sees it.
  htmlLimitedBots: /.*/,
  // outputFileTracingRoot: path.join(__dirname, ".."),

  // The private portal must never be cached by a shared cache or indexed. Set here rather than in
  // proxy.ts so it applies regardless of the proxy.
  async headers() {
    const privateHeaders = [
      { key: "Cache-Control", value: "private, no-store, max-age=0" },
      { key: "X-Robots-Tag", value: "noindex, nofollow" },
      { key: "X-Frame-Options", value: "DENY" },
      { key: "Referrer-Policy", value: "no-referrer" },
    ];
    return [
      { source: "/portal", headers: privateHeaders },
      { source: "/portal/:path*", headers: privateHeaders },
    ];
  },

  async redirects() {
    return [
      { source: "/services", destination: "/skills", permanent: true },
      { source: "/services/:path*", destination: "/skills", permanent: true },
      { source: "/solutions", destination: "/skills", permanent: true },
      { source: "/solutions/:path*", destination: "/skills", permanent: true },
      { source: "/industries", destination: "/about", permanent: true },
    ];
  },
};

export default nextConfig;
