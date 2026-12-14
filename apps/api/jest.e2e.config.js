/** e2e tests: test/**\/*.e2e-spec.ts (boot the real Nest app; later steps run them against real PostgreSQL) */
module.exports = {
  rootDir: 'test',
  testEnvironment: 'node',
  testRegex: '.*\\.e2e-spec\\.ts$',
  transform: { '^.+\\.ts$': ['ts-jest', { tsconfig: '<rootDir>/../tsconfig.json' }] },
  moduleFileExtensions: ['ts', 'js', 'json'],
  setupFiles: ['<rootDir>/setup-env.ts'],
  testTimeout: 60_000,
};
