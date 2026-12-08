const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

/**
 * Returns true if a filename is a local environment or runtime-vault secret file
 * that must never be included in the Cloudzyro deployment archive.
 */
function isForbiddenEnvFile(name) {
  const normalizedName = name.toLowerCase();
  return (
    normalizedName.startsWith('.env') ||
    normalizedName === '.vault-runtime.env' ||
    normalizedName.endsWith('.vault-runtime.env')
  );
}

function assertRealDirectory(directoryPath, label) {
  let stats;
  try {
    stats = fs.lstatSync(directoryPath);
  } catch (error) {
    if (error && error.code === 'ENOENT') {
      throw new Error(`Required packaging directory is missing: ${label}`);
    }
    throw error;
  }

  if (stats.isSymbolicLink() || !stats.isDirectory()) {
    throw new Error(`Unsafe packaging directory: ${label} must be a real directory, not a symlink`);
  }
}

function assertRegularFile(filePath, label, required = true) {
  let stats;
  try {
    stats = fs.lstatSync(filePath);
  } catch (error) {
    if (error && error.code === 'ENOENT' && !required) return false;
    if (error && error.code === 'ENOENT') {
      throw new Error(`Required packaging file is missing: ${label}`);
    }
    throw error;
  }

  if (stats.isSymbolicLink() || !stats.isFile()) {
    throw new Error(`Unsafe packaging file: ${label} must be a regular file, not a symlink`);
  }
  return true;
}

/**
 * Recursively copies a directory into the staging folder while excluding
 * forbidden environment/secret files and anything the caller marks as excluded.
 */
function copyDir(src, dest, shouldSkip = () => false) {
  assertRealDirectory(src, src);
  fs.mkdirSync(dest, { recursive: true });
  const entries = fs.readdirSync(src, { withFileTypes: true });
  for (const entry of entries) {
    if (isForbiddenEnvFile(entry.name)) continue;
    const srcPath = path.join(src, entry.name);
    if (shouldSkip(srcPath)) continue;
    const destPath = path.join(dest, entry.name);
    if (entry.isSymbolicLink()) continue;
    if (entry.isDirectory()) {
      copyDir(srcPath, destPath, shouldSkip);
    } else if (entry.isFile()) {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

/**
 * Packages the server-only Cloudzyro deployment archive and guarantees
 * removal of the temporary staging directory on both success and failure.
 */
function buildCloudzyroBackendZip(options = {}) {
  const tempRoot = options.tempDir || process.env.TEMP || 'C:\\Users\\DELL\\AppData\\Local\\Temp';
  const sourceRoot = options.sourceRoot || process.cwd();
  const stageDir = options.stageDir || path.join(tempRoot, 'cloudzyro-stage');
  const zipPath = options.zipPath || path.join(tempRoot, 'cloudzyro-server-only.zip');
  const archiveRunner =
    options.archiveRunner ||
    ((targetZip, sourceStage) => {
      execSync(`tar -a -cf "${targetZip}" -C "${sourceStage}" .`);
    });

  // Validate every explicit input before touching the staging directory. This
  // prevents symlinked roots or root files from redirecting copies outside the
  // intended source tree, and avoids replacing a prior stage on invalid input.
  assertRealDirectory(sourceRoot, 'source root');
  assertRegularFile(path.join(sourceRoot, 'package.backend.json'), 'package.backend.json');
  assertRegularFile(path.join(sourceRoot, 'server.ts'), 'server.ts');
  assertRegularFile(path.join(sourceRoot, 'tsconfig.json'), 'tsconfig.json', false);
  assertRealDirectory(path.join(sourceRoot, 'api'), 'api');
  assertRealDirectory(path.join(sourceRoot, 'src'), 'src');
  assertRealDirectory(path.join(sourceRoot, 'public'), 'public');

  try {
    if (fs.existsSync(stageDir)) {
      fs.rmSync(stageDir, { recursive: true, force: true });
    }
    fs.mkdirSync(stageDir, { recursive: true });

    // Copy package.backend.json as package.json
    fs.copyFileSync(path.join(sourceRoot, 'package.backend.json'), path.join(stageDir, 'package.json'));

    // Copy server.ts and tsconfig.json
    fs.copyFileSync(path.join(sourceRoot, 'server.ts'), path.join(stageDir, 'server.ts'));
    if (fs.existsSync(path.join(sourceRoot, 'tsconfig.json'))) {
      fs.copyFileSync(path.join(sourceRoot, 'tsconfig.json'), path.join(stageDir, 'tsconfig.json'));
    }

    // Copy directories: api, src, public (forbidden .env* files are filtered out)
    copyDir(path.join(sourceRoot, 'api'), path.join(stageDir, 'api'));
    // Test sources are not part of the server runtime; keep them out of the archive.
    const testsDir = path.join(sourceRoot, 'src', 'tests');
    copyDir(path.join(sourceRoot, 'src'), path.join(stageDir, 'src'), (fullPath) => fullPath === testsDir);
    copyDir(path.join(sourceRoot, 'public'), path.join(stageDir, 'public'));

    if (fs.existsSync(zipPath)) {
      fs.unlinkSync(zipPath);
    }

    archiveRunner(zipPath, stageDir);
    const size = fs.statSync(zipPath).size;
    console.log('Archive created successfully at:', zipPath, 'Size:', size, 'bytes');
    return { zipPath, stageDir, size };
  } finally {
    if (fs.existsSync(stageDir)) {
      fs.rmSync(stageDir, { recursive: true, force: true });
    }
  }
}

if (require.main === module) {
  buildCloudzyroBackendZip();
}

module.exports = {
  buildCloudzyroBackendZip,
  copyDir,
  isForbiddenEnvFile,
};
