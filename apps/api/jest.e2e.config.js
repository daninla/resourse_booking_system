/** e2e tests: test/**\/*.e2e-spec.ts (boot the real Nest app; later steps run them against real PostgreSQL) */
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
