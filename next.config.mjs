/** @type {import('next').NextConfig} */
const nextConfig = {
  output: "standalone",
  serverExternalPackages: ["bullmq", "ioredis"],
  turbopack: {},
  experimental: {
    optimizePackageImports: [
      "lucide-react",
      "@tabler/icons-react",
      "date-fns",
      "framer-motion",
    ],
  },
  webpack: (config, { dev }) => {
    if (dev) {
      const existingIgnored = Array.isArray(config.watchOptions?.ignored)
        ? config.watchOptions.ignored
        : config.watchOptions?.ignored
          ? [config.watchOptions.ignored]
          : [];
      config.watchOptions = {
        ...config.watchOptions,
        ignored: [
          ...existingIgnored,
          "**/.cache/**",
          "**/public/uploads/**",
          "**/uploads/**",
          "**/dist/**",
        ],
      };
    }
    return config;
  },
};

export default nextConfig;
