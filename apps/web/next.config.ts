import type { NextConfig } from 'next';

const config: NextConfig = {
  transpilePackages: ['@gridlock/shared'],
  devIndicators: false,
};
export default config;
