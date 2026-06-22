import type { Config } from "jest";
import nextJest from "next/jest.js";

const createJestConfig = nextJest({ dir: "./" });

const config: Config = {
  coverageProvider: "v8",
  testEnvironment: "jsdom",
  setupFilesAfterEnv: ["<rootDir>/jest.setup.ts"],
  testPathIgnorePatterns: ["<rootDir>/node_modules/", "<rootDir>/.next/", "<rootDir>/e2e/"],
  moduleNameMapper: {
    "^@/(.*)$": "<rootDir>/src/$1",
  },
  collectCoverageFrom: [
    "src/**/*.{ts,tsx}",
    "!src/**/*.d.ts",
    "!src/**/layout.tsx",
  ],
  coverageReporters: ["text", "lcov", "json-summary"],
};

// msw v2 ships ESM dependencies (rettime, headers-polyfill, @open-draft/deferred-promise).
// Next.js's default transformIgnorePatterns blocks node_modules, so we override it
// to allow those specific packages to be transformed by Babel/ts-jest.
export default async () => {
  const cfg = await createJestConfig(config)();
  cfg.transformIgnorePatterns = [
    // Allow Jest to transform msw v2's ESM-only dependencies
    "/node_modules/(?!(rettime|headers-polyfill|until-async|set-cookie-parser|@open-draft\\/deferred-promise)/)",
  ];
  return cfg;
};
