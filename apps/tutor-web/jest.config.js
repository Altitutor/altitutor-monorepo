/** @type {import('jest').Config} */
const config = {
  maxWorkers: 2,
  testEnvironment: 'jsdom',
  setupFilesAfterEnv: ['<rootDir>/jest.setup.ts'],
  moduleNameMapper: {
    '\\.(css|less|scss|sass)$': '<rootDir>/jest.style-mock.js',
    '^@/components/(.*)$': '<rootDir>/src/components/$1',
    '^@/lib/(.*)$': '<rootDir>/src/lib/$1',
    '^@/(.*)$': '<rootDir>/src/$1',
    '^@altitutor/shared$': '<rootDir>/../../packages/shared/src/index.ts',
    '^@altitutor/shared/(.*)$': '<rootDir>/../../packages/shared/src/$1',
    '^@altitutor/ui$': '<rootDir>/../../packages/ui/src/index.ts',
    '^@altitutor/ui/(.*)$': '<rootDir>/../../packages/ui/src/$1',
    // Workspace packages point at dist/; map to source so tests work without a build (CI).
    '^@altitutor/ucat-response-contract$':
      '<rootDir>/../../packages/ucat-response-contract/src/index.ts',
    '^@altitutor/ucat-response-contract/(.*)$':
      '<rootDir>/../../packages/ucat-response-contract/src/$1',
    '^@altitutor/ucat-blueprint$':
      '<rootDir>/../../packages/ucat-blueprint/src/index.ts',
    '^@altitutor/ucat-blueprint/(.*)$':
      '<rootDir>/../../packages/ucat-blueprint/src/$1',
    '^@altitutor/ucat-percentiles$':
      '<rootDir>/../../packages/ucat-percentiles/src/index.ts',
    '^@altitutor/ucat-percentiles/(.*)$':
      '<rootDir>/../../packages/ucat-percentiles/src/$1',
  },
  testMatch: ['**/__tests__/**/*.test.[jt]s?(x)'],
  testPathIgnorePatterns: ['/node_modules/', '-browser\\.test\\.ts$'],
  transform: {
    '^.+\\.(t|j)sx?$': ['@swc/jest', { jsc: { transform: { react: { runtime: 'automatic' } } } }],
  },
  transformIgnorePatterns: ['node_modules/.pnpm/(?!(marked)@)', 'node_modules/(?!.pnpm|marked)'],
  moduleFileExtensions: ['ts', 'tsx', 'js', 'jsx', 'json', 'node'],
  passWithNoTests: true,
  collectCoverageFrom: [
    'src/**/*.{ts,tsx}',
    '!src/**/*.d.ts',
    '!src/**/*.stories.{ts,tsx}',
    '!src/**/__tests__/**',
    '!src/**/*.test.{ts,tsx}',
  ],
  coverageThreshold: {
    global: {
      branches: 0,
      functions: 0,
      lines: 0,
      statements: 0,
    },
  },
};

module.exports = config;
