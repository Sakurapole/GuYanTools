const { stageBuiltinNative, stageExecutable } = require('./stage-builtin-native.cjs');

function main() {
  return stageBuiltinNative('desktop-widgets');
}

if (require.main === module) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}

module.exports = { main, stageExecutable };
