// Production dashboard packages are pooled Worker + Remote UI only.
// Legacy browser fixture generation was intentionally removed; old packages are rejected at registration.
const fs=require('node:fs');const path=require('node:path');const crypto=require('node:crypto');
function preparePooledFixture(directory,suffix=''){
  const sourceRoot=path.join(__dirname,'dist');
  const manifest=JSON.parse(fs.readFileSync(path.join(sourceRoot,'guyantools.plugin.json'),'utf8'));
  if(suffix){
    manifest.id += suffix;
    manifest.name += suffix;
    manifest.displayName += suffix;
  }
  fs.mkdirSync(path.join(directory,'dist'),{recursive:true});
  fs.copyFileSync(path.join(sourceRoot,'worker.js'),path.join(directory,'dist','worker.js'));
  fs.copyFileSync(path.join(sourceRoot,'worker.bundle.json'),path.join(directory,'dist','worker.bundle.json'));
  fs.writeFileSync(path.join(directory,'guyantools.plugin.json'),JSON.stringify(manifest,null,2)+'\n');
  const sha256=crypto.createHash('sha256').update(fs.readFileSync(path.join(directory,'dist','worker.js'))).digest('hex');
  return {...manifest,workerSha256:sha256};
}
module.exports=preparePooledFixture;
if(require.main===module){if(!process.argv[2])throw Error('Usage: node prepare.cjs <new-plugin-directory> [suffix]');preparePooledFixture(path.resolve(process.argv[2]),process.argv[3]||'');}
