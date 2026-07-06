/** @type {import('jest').Config} */
module.exports = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  testMatch: ['**/*.test.ts'],
  // *.realdb.test.ts needs a live local Postgres with migrations applied and
  // vod_app_role configured (unlike every other test here, which mocks
  // db/client) — excluded from the default `npm test` run so CI-less/no-DB
  // dev machines aren't broken. Run explicitly via `npm run test:realdb`.
  testPathIgnorePatterns: ['/node_modules/', '\\.realdb\\.test\\.ts$'],
  // Sequential execution is required: timing-sensitive tests (OWASP-01, auth.timing)
  // use real bcrypt cost-12. Parallel workers starve each other and cause flaky diffs.
  maxWorkers: 1,
  collectCoverageFrom: [
    'src/**/*.ts',
    '!src/server.ts',
    '!src/db/seed.ts',
    '!src/db/client.ts',
    '!src/**/*.d.ts',
  ],
  coverageThreshold: {
    global: {
      lines: 90,
      functions: 90,
      branches: 80,
      statements: 90,
    },
  },
};
