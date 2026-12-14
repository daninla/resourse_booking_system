/** e2e tests: test/**\/*.e2e-spec.ts (boot the real Nest app; later steps run them against real PostgreSQL) */
// Run tests in UTC, like the production container, so nothing passes only because the
// developer's machine happens to be in Europe/Kyiv. Must be set before workers start.
process.env.TZ = 'UTC';

module.exports = {
  rootDir: 'test',
  testEnvironment: 'node',
  testRegex: '.*\\.e2e-spec\\.ts$',
  transform: { '^.+\\.ts$': ['ts-jest', { tsconfig: '<rootDir>/../tsconfig.json' }] },
  // The generated Prisma client imports './x.js' for files that are really './x.ts'.
  moduleNameMapper: { '^(\\.{1,2}/.*)\\.js$': '$1' },
  moduleFileExtensions: ['ts', 'js', 'json'],
  // Real PostgreSQL via Testcontainers: started once, migrated with the real migrations.
  globalSetup: '<rootDir>/global-setup.ts',
  globalTeardown: '<rootDir>/global-teardown.ts',
  setupFiles: ['<rootDir>/setup-env.ts'],
  testTimeout: 60_000,
};
