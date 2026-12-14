/** Unit tests: src/**\/*.spec.ts */
// Run tests in UTC, like the production container, so nothing passes only because the
// developer's machine happens to be in Europe/Kyiv. Must be set before workers start.
process.env.TZ = 'UTC';

module.exports = {
  rootDir: 'src',
  testEnvironment: 'node',
  testRegex: '.*\\.spec\\.ts$',
  transform: { '^.+\\.ts$': ['ts-jest', { tsconfig: '<rootDir>/../tsconfig.json' }] },
  // The generated Prisma client imports './x.js' for files that are really './x.ts'.
  moduleNameMapper: { '^(\\.{1,2}/.*)\\.js$': '$1' },
  moduleFileExtensions: ['ts', 'js', 'json'],
};
