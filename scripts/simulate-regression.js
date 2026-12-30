'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

function copyDir(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const srcPath = path.join(src, entry.name);
    const destPath = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      copyDir(srcPath, destPath);
    } else {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

function main() {
  const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'gate-regression-demo-'));
  const rootDir = path.resolve(__dirname, '..');

  try {
    copyDir(path.join(rootDir, 'src'), path.join(sandbox, 'src'));
    copyDir(path.join(rootDir, 'scripts'), path.join(sandbox, 'scripts'));
    copyDir(path.join(rootDir, 'public'), path.join(sandbox, 'public'));

    // Inject deliberate regression in cancel(): deletes booking instead of soft-cancelling
    const storeFile = path.join(sandbox, 'src', 'store.js');
    const original = fs.readFileSync(storeFile, 'utf8');
    const broken = original.replace(
      'db.bookings[index] = cancelled;',
      'db.bookings.splice(index, 1); // DELIBERATE BUG: deletes user data on cancel'
    );
    if (broken === original) {
      throw new Error('Could not inject deliberate fault into sandbox store.js');
    }
    fs.writeFileSync(storeFile, broken, 'utf8');

    console.log('>>> Running Release Gate against deliberately broken draft copy...');
    const result = spawnSync(process.execPath, [path.join(sandbox, 'scripts', 'release-gate.js')], {
      encoding: 'utf8',
    });

    process.stdout.write(result.stdout);
    process.stderr.write(result.stderr);

    if (result.status === 0) {
      console.error('ERROR: Release gate did NOT catch the deliberate regression!');
      process.exitCode = 1;
    } else {
      console.log(`\n>>> Verified: Release gate blocked the broken build (exit code ${result.status}).`);
    }
  } finally {
    fs.rmSync(sandbox, { recursive: true, force: true });
  }
}

main();