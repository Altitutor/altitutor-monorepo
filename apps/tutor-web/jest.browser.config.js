const base = require('./jest.config')

module.exports = {
  ...base,
  testMatch: ['**/__tests__/**/*-browser.test.ts'],
  testPathIgnorePatterns: ['/node_modules/'],
  passWithNoTests: false,
}
