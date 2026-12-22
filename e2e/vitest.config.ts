import { defineConfig } from 'vitest/config';

// The end-to-end test, kept out of `pnpm run test`: it needs the built app, a display and PulseAudio.
export default defineConfig({
  test: {
    include: ['e2e/**/*.e2e.ts'],
    environment: 'node',
    // The files run side by side, each with its own app, profile and services. Within a file, every step
    // builds on the one before, so after a failure the rest would only fail for the same reason.
    bail: 1,
    testTimeout: 60_000,
    hookTimeout: 60_000,
  },
});
