const { defineConfig } = require('eslint/config');
const expoConfig = require('eslint-config-expo/flat');

module.exports = defineConfig([
  expoConfig,
  {
    ignores: ['dist-web/**', 'demo/**', 'android/**', 'server/dist/**', 'server/android/**', 'server/node_modules/**'],
  },
]);
