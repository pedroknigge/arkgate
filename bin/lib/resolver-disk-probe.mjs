/**
 * Existence probes for one module-resolution pass over an unchanging tree.
 *
 * TypeScript asks for the same few directories thousands of times, and most of
 * its questions are misses (`foo.ts`, `foo.tsx`, `foo.d.ts`, `foo/index.ts`, one
 * `node_modules` per ancestor). One listing per directory answers all of them.
 * A listing only answers what it proves: links, unusual entries, unreadable
 * directories, and names the filesystem may fold (case, Unicode form) go to `stat`.
 */
import fs from 'node:fs';
import path from 'node:path';

const FILE = 1;
const DIRECTORY = 2;
const ABSENT = 3;
const UNKNOWN = 4;

const NON_ASCII = /[^\x00-\x7f]/;
/** Windows also matches short names and names with trailing dots: always `stat` there. */
const LISTINGS_ARE_EXACT = process.platform !== 'win32';

function entryKind(entry) {
  if (entry.isFile()) return FILE;
  return entry.isDirectory() ? DIRECTORY : UNKNOWN;
}

function statKind(absolute) {
  try {
    const stat = fs.statSync(absolute, { throwIfNoEntry: false });
    if (stat?.isFile()) return FILE;
    return stat?.isDirectory() ? DIRECTORY : ABSENT;
  } catch {
    return ABSENT;
  }
}

export function createDiskProbe(root) {
  const listings = new Map();
  const statKinds = new Map();
  const realpaths = new Map();
  const realDirectories = new Map();

  // Ancestors of the project are probed but never listed.
  const mayList = (directory) =>
    LISTINGS_ARE_EXACT &&
    (directory === root ||
      directory.startsWith(root.endsWith(path.sep) ? root : `${root}${path.sep}`) ||
      directory.includes(`${path.sep}node_modules`));

  const listDirectory = (directory) => {
    if (!mayList(directory)) return undefined;
    let listing = listings.get(directory);
    if (listing !== undefined) return listing;
    listing = null;
    // A listed parent already proves a missing directory without a failing syscall.
    if (kindOf(directory) === ABSENT) listing = ABSENT;
    else {
      try {
        const names = new Map();
        const folded = new Set();
        for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
          names.set(entry.name, entryKind(entry));
          folded.add(NON_ASCII.test(entry.name) ? UNKNOWN : entry.name.toLowerCase());
        }
        listing = { names, folded };
      } catch {
        // Unreadable: every probe below it falls back to `stat`.
      }
    }
    listings.set(directory, listing);
    return listing;
  };

  const listedKind = (absolute) => {
    const directory = path.dirname(absolute);
    if (directory === absolute) return UNKNOWN;
    const listing = listDirectory(directory);
    if (!listing) return UNKNOWN;
    if (listing === ABSENT) return ABSENT;
    const name = path.basename(absolute);
    const exact = listing.names.get(name);
    if (exact !== undefined) return exact;
    const mayFold =
      NON_ASCII.test(name) ||
      listing.folded.has(UNKNOWN) ||
      listing.folded.has(name.toLowerCase());
    return mayFold ? UNKNOWN : ABSENT;
  };

  const kindOf = (absolute) => {
    const listed = listedKind(absolute);
    if (listed !== UNKNOWN) return listed;
    let kind = statKinds.get(absolute);
    if (kind === undefined) {
      kind = statKind(absolute);
      statKinds.set(absolute, kind);
    }
    return kind;
  };

  /** Real path of a directory that may be missing: its nearest existing parent decides. */
  const realDirectory = (directory) => {
    let real = realDirectories.get(directory);
    if (real !== undefined) return real;
    const parent = path.dirname(directory);
    if (parent === directory) real = directory;
    else if (kindOf(directory) === ABSENT) real = path.join(realDirectory(parent), path.basename(directory));
    else {
      try {
        real = fs.realpathSync(directory);
      } catch {
        real = directory;
      }
    }
    realDirectories.set(directory, real);
    return real;
  };

  return {
    /** `absolute` with the links of its parent resolved. The last name stays as it is. */
    throughLinkedParent: (absolute) =>
      path.join(realDirectory(path.dirname(absolute)), path.basename(absolute)),
    fileExists: (absolute) => kindOf(absolute) === FILE,
    directoryExists: (absolute) => kindOf(absolute) === DIRECTORY,
    /** Real path from `resolve`, asked once per path. */
    realpath(absolute, resolve) {
      let real = realpaths.get(absolute);
      if (real === undefined) {
        real = resolve(absolute);
        realpaths.set(absolute, real);
      }
      return real;
    },
    dispose() {
      listings.clear();
      statKinds.clear();
      realpaths.clear();
      realDirectories.clear();
    },
  };
}
