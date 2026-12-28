/** Z07 transport only; ark-mcp-runtime owns every hook decision. */
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { privateTempDirectory, secureDirectory, userId } from './private-temp-dir.mjs';

/** 2: the server acknowledges a request before it evaluates it. */
export const RESIDENT_HOOK_PROTOCOL_VERSION = 2;
/** No acknowledgement in this time means a dead or busy server: evaluate one-shot instead. */
const ACKNOWLEDGE_TIMEOUT_MS = 400;
const TAKEOVER_ATTEMPTS = 5;
const RESIDENT_DOCTOR_ENV = [
  'ARK_ACTIVE_HOST',
  'ARK_DOCTOR_GITHUB',
  'CODEX_HOME',
  'CODEX_CI',
  'CODEX_SANDBOX',
  'CODEX_SESSION_ID',
  'CODEX_THREAD_ID',
  'CLAUDE_CODE',
  'CLAUDE_CODE_ENTRYPOINT',
  'CLAUDE_PROJECT_DIR',
  'CLAUDECODE',
  'CURSOR_AGENT',
  'CURSOR_AGENT_CLI',
  'CURSOR_TRACE_ID',
  'GH_HOST',
  'GH_TOKEN',
  'GITHUB_TOKEN',
  'GROK_BUILD',
  'GROK_AGENT',
  'GROK_SESSION_ID',
  'GROK_WORKSPACE_ROOT',
  'ANTIGRAVITY',
  'ANTIGRAVITY_AGENT',
  'ANTIGRAVITY_WORKSPACE',
  'HOME',
  'HOMEDRIVE',
  'HOMEPATH',
  'PATH',
  'USERPROFILE',
  'XAI_GROK',
];

export function residentDoctorEnvironment(env = process.env) {
  const hash = createHash('sha256');
  for (const name of RESIDENT_DOCTOR_ENV) {
    hash.update(name).update('\0').update(env[name] ?? '').update('\0');
  }
  return { digest: `sha256:${hash.digest('hex')}` };
}

function isInstalledInNodeModules(packageRoot) {
  return path.resolve(packageRoot).split(/[\\/]+/).includes('node_modules');
}

function statToken(filePath) {
  try {
    const stat = fs.statSync(filePath, { bigint: true });
    const mtime = stat.mtimeNs !== undefined ? String(stat.mtimeNs) : String(stat.mtimeMs);
    return `${String(stat.size)}:${mtime}`;
  } catch {
    return 'missing';
  }
}

function residentRuntimeIdentity(launcher) {
  const hash = createHash('sha256');
  const packageRoot = path.dirname(path.dirname(launcher));
  const pkgPath = path.join(packageRoot, 'package.json');
  if (isInstalledInNodeModules(packageRoot) && process.env.ARK_RESIDENT_STRICT_HASH !== '1') {
    let pkgVersion = 'missing';
    try {
      const parsed = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
      pkgVersion = typeof parsed?.version === 'string' ? parsed.version : 'unknown';
    } catch {
      pkgVersion = 'missing';
    }
    hash
      .update('fast\0')
      .update(pkgVersion)
      .update('\0')
      .update(statToken(pkgPath))
      .update('\0')
      .update(statToken(path.join(packageRoot, 'dist', 'index.js')));
    return hash.digest('hex');
  }
  const files = [pkgPath];
  const visit = (directory) => {
    try {
      for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
        const absolute = path.join(directory, entry.name);
        if (entry.isDirectory()) visit(absolute);
        else if (/\.(?:[cm]?js|json)$/.test(entry.name)) files.push(absolute);
      }
    } catch { files.push(directory); }
  };
  visit(path.join(packageRoot, 'bin'));
  visit(path.join(packageRoot, 'dist'));
  for (const file of [...new Set(files)].sort()) {
    hash.update(path.relative(packageRoot, file)).update('\0');
    try { hash.update(fs.readFileSync(file)); } catch { hash.update('missing'); }
    hash.update('\0');
  }
  return hash.digest('hex');
}

function realpathOrResolve(value) {
  const resolved = path.resolve(value);
  try { return fs.realpathSync(resolved); } catch { return resolved; }
}

export function residentInvocationIdentity({ root, config, manifest, tsconfig }) {
  const lexicalRoot = path.resolve(root);
  const realRoot = realpathOrResolve(lexicalRoot);
  const projectPath = (value) => {
    if (!value) return null;
    const absolute = path.isAbsolute(value)
      ? path.resolve(value)
      : path.resolve(lexicalRoot, value);
    const relative = path.relative(lexicalRoot, absolute);
    const contained =
      relative === '' ||
      (!path.isAbsolute(relative) && relative !== '..' && !relative.startsWith(`..${path.sep}`));
    return realpathOrResolve(contained ? path.resolve(realRoot, relative) : absolute);
  };
  return {
    root: realRoot,
    config: projectPath(config),
    manifest: projectPath(manifest),
    tsconfig: projectPath(tsconfig),
  };
}

export function residentHookEndpoint({ root, config, manifest, tsconfig, launcher }) {
  const invocation = residentInvocationIdentity({ root, config, manifest, tsconfig });
  const realLauncher = realpathOrResolve(launcher);
  const directory = privateTempDirectory();
  const digest = createHash('sha256').update(JSON.stringify({
    ...invocation,
    launcher: realLauncher,
    executable: realpathOrResolve(process.execPath),
    protocolVersion: RESIDENT_HOOK_PROTOCOL_VERSION,
    runtimeIdentity: residentRuntimeIdentity(realLauncher),
  })).digest('hex').slice(0, 24);
  return {
    directory,
    socket: process.platform === 'win32'
      ? `\\\\.\\pipe\\arkgate-z07-${userId()}-${digest}`
      : path.join(directory, `${digest}.sock`),
  };
}

export function residentEnvironmentIdentity(paths, tokens = []) {
  const hash = createHash('sha256');
  for (const token of [...tokens].map(String).sort()) hash.update('token\0').update(token).update('\0');
  for (const file of [...new Set(paths.map((entry) => path.resolve(entry)))].sort()) {
    hash.update('path\0').update(file).update('\0');
    try {
      const stat = fs.lstatSync(file);
      if (stat.isSymbolicLink()) {
        hash.update('link\0').update(fs.readlinkSync(file)).update('\0');
        hash.update(fs.realpathSync(file)).update('\0');
        const target = fs.statSync(file);
        if (target.isFile()) hash.update('target-file\0').update(fs.readFileSync(file));
        else hash.update('target-other\0');
      }
      else if (stat.isFile()) hash.update('file\0').update(fs.readFileSync(file));
      else hash.update('other\0');
    } catch { hash.update('missing\0'); }
    hash.update('\0');
  }
  return `sha256:${hash.digest('hex')}`;
}

function inputState(file) { // Stryker disable StringLiteral: opaque state tags have no public meaning
  let stat;
  try {
    stat = fs.lstatSync(file, { bigint: true, throwIfNoEntry: false });
  } catch (error) {
    if (error.code !== 'ENOTDIR') throw error;
  }
  if (!stat) return 'missing';
  const metadata = [stat.dev, stat.ino, stat.mode, stat.size, stat.mtimeNs, stat.ctimeNs]
    .map(String)
    .join(':');
  if (stat.isSymbolicLink()) {
    const target = fs.realpathSync(file);
    const targetStat = fs.statSync(file, { bigint: true });
    return `link:${metadata}:${fs.readlinkSync(file)}:${target}:${[
      targetStat.dev,
      targetStat.ino,
      targetStat.mode,
      targetStat.size,
      targetStat.mtimeNs,
      targetStat.ctimeNs,
    ].map(String).join(':')}`;
  }
  if (stat.isDirectory()) {
    const entries = fs.readdirSync(file, { withFileTypes: true })
      .map((entry) => `${entry.name}:${entry.isDirectory() ? 'd' : entry.isFile() ? 'f' : 'o'}`)
      .sort();
    return `dir:${metadata}:${entries.join('\0')}`;
  }
  return `${stat.isFile() ? 'file' : 'other'}:${metadata}`;
} // Stryker restore StringLiteral

/** Process-local, metadata-based invalidation ledger; never a persisted result cache. */
export function createResidentInputLedger(paths) {
  const normalized = [...new Set(paths.map((entry) => path.resolve(entry)))].sort();
  const states = new Map(normalized.map((file) => [file, inputState(file)]));
  return {
    paths: normalized,
    matches(candidatePaths = normalized) {
      try {
        const candidate = [...new Set(candidatePaths.map((entry) => path.resolve(entry)))].sort();
        return (
          candidate.length === normalized.length &&
          candidate.every((file, index) =>
            file === normalized[index] && inputState(file) === states.get(file)
          )
        );
      } catch {
        return false;
      }
    },
  };
}

/** Newline-delimited JSON frames, or `onOverflow` when a peer sends more than `limit` characters. */
function onFrames(socket, limit, onFrame, onOverflow) {
  let buffered = '';
  socket.setEncoding('utf8');
  socket.on('data', (chunk) => {
    buffered += chunk;
    if (buffered.length > limit) return onOverflow();
    for (let end = buffered.indexOf('\n'); end >= 0; end = buffered.indexOf('\n')) {
      const frame = buffered.slice(0, end);
      buffered = buffered.slice(end + 1);
      onFrame(frame);
    }
  });
}

/**
 * Ask the resident server for one answer, or `null` to evaluate one-shot. The server
 * acknowledges at once; only an acknowledged request may wait up to `timeoutMs`.
 */
export function requestResidentHook({ socket, request, timeoutMs }) {
  return new Promise((resolve) => {
    let timer;
    const client = net.createConnection(socket);
    const finish = (value) => {
      clearTimeout(timer);
      client.destroy();
      resolve(value);
    };
    const giveUpAfter = (limit) => {
      clearTimeout(timer);
      timer = setTimeout(() => finish(null), limit);
    };
    giveUpAfter(Math.min(ACKNOWLEDGE_TIMEOUT_MS, timeoutMs));
    client.once('connect', () => client.write(`${JSON.stringify(request)}\n`));
    onFrames(client, 24 * 1024 * 1024, (frame) => {
      let parsed;
      try { parsed = JSON.parse(frame); } catch { return finish(null); }
      if (parsed?.protocolVersion !== RESIDENT_HOOK_PROTOCOL_VERSION) return finish(null);
      if (parsed.accepted === true) giveUpAfter(timeoutMs);
      else finish(parsed);
    }, () => finish(null));
    client.once('error', () => finish(null));
    client.once('end', () => finish(null));
  });
}

function serveResidentClient(client, handle, release) {
  // Clients give up and disconnect; that must never surface as an unhandled socket error.
  client.on('error', () => client.destroy());
  client.unref();
  let handled = false;
  onFrames(client, 12 * 1024 * 1024, (frame) => {
    if (handled) return;
    handled = true;
    const accepted = { protocolVersion: RESIDENT_HOOK_PROTOCOL_VERSION, accepted: true };
    // The evaluation blocks the event loop, so it starts only once the acknowledgement left.
    client.write(`${JSON.stringify(accepted)}\n`, async (writeError) => {
      if (writeError) return;
      let response;
      let retiring = false;
      const retire = () => { retiring = true; };
      try { response = await handle(JSON.parse(frame), retire); }
      catch { response = { protocolVersion: RESIDENT_HOOK_PROTOCOL_VERSION, fallback: true }; }
      const afterAnswer = () => { if (retiring) release(); };
      if (client.destroyed) afterAnswer();
      else client.end(`${JSON.stringify(response)}\n`, afterAnswer);
    });
  }, () => client.destroy());
}

/** Tells two sockets bound to the same path apart; `null` when the path is free or a Windows pipe. */
function socketIdentity(socket) {
  if (process.platform === 'win32') return null;
  const stat = fs.lstatSync(socket, { bigint: true, throwIfNoEntry: false });
  return stat ? `${stat.dev}:${stat.ino}:${stat.mtimeNs}` : null;
}

/** Resolves to the listening server, or to the listen error. */
function listen(socket, onClient) {
  return new Promise((resolve) => {
    const server = net.createServer(onClient);
    server.once('error', resolve);
    server.listen(socket, () => {
      server.off('error', resolve);
      // A failed accept (e.g. too many open files) costs that client a one-shot run, not the server.
      server.on('error', () => {});
      server.unref();
      resolve(server);
    });
  });
}

/** Resolves to an open connection to the endpoint's live owner, or to the connect error. */
function connectOwner(socket) {
  return new Promise((resolve) => {
    const owner = net.createConnection(socket);
    owner.once('error', resolve);
    owner.once('connect', () => {
      owner.off('error', resolve);
      owner.on('error', () => owner.destroy());
      owner.unref();
      resolve(owner);
    });
  });
}

/**
 * Remove the socket a killed owner left behind, and only that one. The rename is atomic, so
 * of several servers just one gets a given file; whoever caught a socket bound after
 * `identity` was read puts it back.
 */
function removeDeadSocket(socket, identity) {
  const grave = `${socket}.${process.pid}`;
  try {
    fs.renameSync(socket, grave);
    if (socketIdentity(grave) === identity) fs.unlinkSync(grave);
    else fs.renameSync(grave, socket);
  } catch { /* Another server removed it first. */ }
}

/**
 * Serve the endpoint, or stand by while another live server of the same project does. A
 * standby holds a connection to the owner, so it learns at once when the owner goes away
 * (even by SIGKILL) and takes the endpoint over. `handle(request, retire)` may call `retire`
 * to give the endpoint up once its answer has left.
 */
export async function startResidentHookServer({ endpoint, handle }) {
  if (!secureDirectory(endpoint.directory)) return null;
  const { socket } = endpoint;
  const clients = new Set();
  let server;
  let ownIdentity;
  let stopped = false;

  const acquire = async () => {
    for (let attempt = 0; attempt < TAKEOVER_ATTEMPTS && !stopped; attempt += 1) {
      const listening = await listen(socket, (client) => {
        clients.add(client);
        client.once('close', () => clients.delete(client));
        serveResidentClient(client, handle, cleanup);
      });
      if (listening instanceof net.Server) {
        server = listening;
        ownIdentity = socketIdentity(socket);
        if (stopped) release();
        return true;
      }
      if (listening.code !== 'EADDRINUSE') return false;
      const seen = socketIdentity(socket);
      const owner = await connectOwner(socket);
      if (owner instanceof net.Socket) {
        owner.once('close', () => { if (!stopped) void acquire(); });
        return true;
      }
      if (owner.code === 'ECONNREFUSED' && seen !== null) removeDeadSocket(socket, seen);
      else if (owner.code !== 'ENOENT') return false;
    }
    return false;
  };

  const release = () => {
    // Closing the server unlinks the path, which by now may belong to a newer owner.
    if (server && socketIdentity(socket) === ownIdentity) server.close();
    // Only after the path is free: a standby takes over as soon as its connection drops.
    for (const client of clients) client.destroy();
  };

  const cleanup = () => {
    if (stopped) return;
    stopped = true;
    release();
  };

  if (!(await acquire())) return null;
  return { cleanup };
}
