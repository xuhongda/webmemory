import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const root = process.cwd();
const releaseDir = path.join(root, 'release');
const version = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version;
const sourceDir = path.join(root, '.output', 'chrome-mv3');
const sourceZip = path.join(root, '.output', `webmemory-${version}-chrome.zip`);
const targetZip = path.join(releaseDir, `WebMemory-${version}.zip`);
const targetDir = path.join(releaseDir, 'WebMemory');

if (!fs.existsSync(sourceZip)) {
  throw new Error(`缺少打包文件：${sourceZip}，请先执行 npm run zip。`);
}

fs.rmSync(releaseDir, { recursive: true, force: true });
fs.mkdirSync(releaseDir, { recursive: true });
fs.copyFileSync(sourceZip, targetZip);
fs.cpSync(sourceDir, targetDir, { recursive: true });

const manifest = JSON.parse(fs.readFileSync(path.join(targetDir, 'manifest.json'), 'utf8'));
if (manifest.manifest_version !== 3) throw new Error('构建产物不是 Manifest V3。');

const hash = crypto.createHash('sha256').update(fs.readFileSync(targetZip)).digest('hex');
fs.writeFileSync(path.join(releaseDir, 'SHA256SUMS.txt'), `${hash}  ${path.basename(targetZip)}\n`, 'utf8');
console.log(`Universal Chrome/Edge release prepared: ${path.relative(root, targetZip)} and release/WebMemory/`);
