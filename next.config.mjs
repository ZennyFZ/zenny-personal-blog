/** @type {import('next').NextConfig} */
const nextConfig = {
  // Self-contained server bundle for `node server.js` on the VPS.
  output: 'standalone',
  eslint: {
    ignoreDuringBuilds: false,
  },
  typescript: {
    ignoreBuildErrors: false,
  },
  images: {
    unoptimized: true,
  },
};

export default nextConfig;
