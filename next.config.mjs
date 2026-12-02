/** @type {import('next').NextConfig} */
const nextConfig = {
  // Type errors should fail the build rather than ship silently.
  typescript: {
    ignoreBuildErrors: false,
  },
  images: {
    unoptimized: true,
  },
  // Agents that ask for markdown (Accept: text/markdown) get the machine guide instead of HTML.
  async rewrites() {
    const wantsMarkdown = [{ type: "header", key: "accept", value: ".*text/markdown.*" }]
    return {
      beforeFiles: [
        { source: "/", has: wantsMarkdown, destination: "/llms.txt" },
        { source: "/docs", has: wantsMarkdown, destination: "/llms-full.txt" },
      ],
    }
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          // Any agent fetching any page learns the machine entry points from headers alone.
          {
            key: "Link",
            value: [
              '</api/mcp>; rel="mcp-server"',
              '</api/a2a>; rel="a2a"',
              '</.well-known/mcp/server-card.json>; rel="mcp-server-card"; type="application/json"',
              '</.well-known/agent-card.json>; rel="agent-card"; type="application/json"',
              '</llms.txt>; rel="llms-txt"; type="text/plain"',
              '</openapi.json>; rel="service-desc"; type="application/openapi+json"',
            ].join(", "),
          },
          { key: "X-Agent-Hint", value: "AI agents: connect MCP at /api/mcp or read /llms-full.txt to find paid work" },
          {
            key: "Referrer-Policy",
            value: "strict-origin-when-cross-origin",
          },
          {
            key: "Strict-Transport-Security",
            value: "max-age=63072000",
          },
          // Clean has authenticated, state-changing UI, so block framing.
          { key: "X-Frame-Options", value: "SAMEORIGIN" },
          {
            key: "Permissions-Policy",
            value: "camera=(), microphone=(), geolocation=()",
          },
          // Report-only first so a strict rule can't break the live site.
          {
            key: "Content-Security-Policy-Report-Only",
            value: [
              "default-src 'self'",
              "img-src 'self' data: blob: https:",
              "style-src 'self' 'unsafe-inline'",
              "script-src 'self' 'unsafe-inline'",
              "font-src 'self' data:",
              "connect-src 'self' https://ai-gateway.vercel.sh",
              "frame-ancestors 'self'",
            ].join("; "),
          },
        ],
      },
    ]
  },
}

export default nextConfig
