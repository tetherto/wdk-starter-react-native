// https://docs.expo.dev/guides/using-eslint/
const { defineConfig } = require('eslint/config');
const expoConfig = require('eslint-config-expo/flat');

module.exports = defineConfig([
  expoConfig,
  {
    ignores: ['dist/*', '.wdk-bundle/*', 'android/*', 'ios/*'],
  },
  {
    settings: {
      // @tetherto/wdk-react-native-core is published as source only: its
      // "types" and "default" exports point at a dist/ that isn't in the
      // package, and Metro (and tsc) load src/index.ts through the
      // "react-native" condition. Resolve the same way, leaving "types" out
      // because it comes first in that package's exports map, so
      // import/no-unresolved doesn't flag every import of it.
      'import/resolver': {
        typescript: {
          conditionNames: ['react-native', 'import', 'require', 'default'],
        },
      },
    },
  },
]);
