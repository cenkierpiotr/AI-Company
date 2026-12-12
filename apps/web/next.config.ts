import type { NextConfig } from 'next';

// UI działa w procesie core (ADR-0008): core jest custom serverem, więc bez standalone i bez własnych nagłówków
// (CSP z nonce i reszta nagłówków ustawia core).
const config: NextConfig = {
  poweredByHeader: false,
  reactStrictMode: true,
};

export default config;
