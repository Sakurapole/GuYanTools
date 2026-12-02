// ESLint 8 loads this scoped config through CommonJS.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const path = require('node:path');

module.exports = {
  settings: {
    'import/resolver': {
      alias: {
        map: [
          ['@plugin-ui', path.resolve(__dirname, '../../../../../packages/plugin-ui/src')],
          [
            '@guyantools/ui-core',
            path.resolve(__dirname, '../../../../../packages/ui-core/dist/index.js'),
          ],
        ],
        extensions: ['.ts', '.js', '.vue', '.json', '.css'],
      },
    },
  },
};
