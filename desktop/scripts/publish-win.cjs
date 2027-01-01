const fs = require('node:fs');
const path = require('node:path');
const { version } = require('../package.json');

// Select exactly the matching installer, block map and feed for each CPU.
// The output directory may contain other versions and local verification builds.
function windowsArtifacts(out, releaseVersion) {
  return ['x64', 'arm64'].flatMap((arch) => {
    const arm = arch === 'arm64';
    const dir = arm ? path.join(out, 'v' + releaseVersion, 'arm64') : out;
    const installer = `GuYanTools-${releaseVersion}-setup-${arch}.exe`;
    return [installer, installer + '.blockmap', arm ? 'latest-arm64.yml' : 'latest.yml'].map(
      (name) => {
        const file = path.join(dir, name);
        const stat = fs.statSync(file);
        if (!stat.isFile() || !stat.size) throw new Error('Invalid Windows release file: ' + file);
        return { file, arch };
      }
    );
  });
}

async function main() {
  const files = windowsArtifacts(path.resolve(__dirname, '../out'), version);
  if (!process.argv.includes('--publish')) {
    console.log(files.map(({ file }) => file).join('\n'));
    return;
  }
  const { publishArtifactsWithOptions } = require('electron-builder');
  const result = await publishArtifactsWithOptions(
    files,
    version,
    path.resolve(__dirname, '../electron-builder.config.cjs'),
    undefined,
    { publish: 'always' }
  );
  if (!result) throw new Error('Windows release upload failed');
}

module.exports = { windowsArtifacts };

if (require.main === module) {
  main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}
