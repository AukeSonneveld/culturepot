import type { NextConfig } from "next";

// Every page is per-user and dynamic (session + database), so Cache Components and
// partial prefetching are off: plain dynamic rendering keeps auth and DB reads simple.
const nextConfig: NextConfig = {};

export default nextConfig;
