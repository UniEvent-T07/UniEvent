import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['e2e/global-setup.test.ts'],
  },
});
