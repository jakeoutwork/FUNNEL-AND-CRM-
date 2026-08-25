/** @type {import('next').NextConfig} */
const nextConfig = {
  // The public funnel lives in /public exactly as it was built.
  // "/" serves the original landing page; the CRM lives under /crm.
  async rewrites() {
    return [{ source: "/", destination: "/index.html" }];
  },
};
export default nextConfig;
