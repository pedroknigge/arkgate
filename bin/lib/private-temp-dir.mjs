/** Per-user directory below the system temp dir: resident sockets and compiled code live here. */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export function userId() {
  return typeof process.getuid === 'function' ? process.getuid() : 'user';
}

export function privateTempDirectory() {
  return path.join(os.tmpdir(), `arkgate-${userId()}`);
}

/** True when `directory` exists, is a real directory of this user, and only this user can open it. */
export function secureDirectory(directory) {
  if (process.platform === 'win32') return true;
  try {
    fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
    const stat = fs.lstatSync(directory);
    if (!stat.isDirectory() || stat.isSymbolicLink()) return false;
    if (typeof process.getuid === 'function' && stat.uid !== process.getuid()) return false;
    fs.chmodSync(directory, 0o700);
    return true;
  } catch { return false; }
}
