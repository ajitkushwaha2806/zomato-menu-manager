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
        ? config.watchOptions.ignored.filter((item) => typeof item === "string" && item.length > 0)
        : typeof config.watchOptions?.ignored === "string" && config.watchOptions.ignored.length > 0
          ? [config.watchOptions.ignored]
          : [];
      config.watchOptions = {
        ...config.watchOptions,
        ignored: [
          ...new Set([
            ...existingIgnored,
            "**/node_modules/**",
            "**/.git/**",
            "**/.next/**",
            "**/.cache/**",
            "**/public/uploads/**",
            "**/uploads/**",
            "**/dist/**",
          ]),
        ],
      };
    }
    return config;
  },
};

export default nextConfig;
