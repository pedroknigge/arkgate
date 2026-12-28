/** Opt-in resident evaluator behind the MCP server: warm write hooks and warm doctor. */
import fs from 'node:fs';
import path from 'node:path';
import { noLayersWarning } from './mcp-contract.mjs';
import {
  createResidentInputLedger,
  RESIDENT_HOOK_PROTOCOL_VERSION,
  residentDoctorEnvironment,
  residentHookEndpoint,
  residentInvocationIdentity,
  startResidentHookServer,
} from './resident-hook.mjs';
import { unsafeCacheDirectoryReason } from './scan-cache.mjs';
import { collectGovernedFiles } from './scan-files.mjs';

const FALLBACK = { protocolVersion: RESIDENT_HOOK_PROTOCOL_VERSION, fallback: true };
const WARM_ANSWER = {
  protocolVersion: RESIDENT_HOOK_PROTOCOL_VERSION,
  fallback: false,
  mode: 'resident-warm',
  resultCache: false,
};

async function answerHook(evaluateHook, engine, args, config, request) {
  let stdout = '';
  let stderr = noLayersWarning(config);
  let status = 0;
  await evaluateHook(
    engine,
    request.payload,
    {
      ...args,
      root: request.root,
      config: request.config,
      manifest: request.manifest ?? undefined,
      tsconfig: request.tsconfig ?? undefined,
      hookRepair: request.hookRepair === true,
      failOnNewSmells: request.failOnNewSmells === true,
      policyAck: request.policyAck ?? undefined,
    },
    {
      grokHookEvent: request.grokHookEvent === true,
      cursorHost: request.cursorHost === true,
      contractSession: request.contractSession === true,
      cwd: typeof request.cwd === 'string' ? request.cwd : undefined,
    },
    {
      stdout: (value) => {
        stdout += value;
      },
      stderr: (value) => {
        stderr += value;
      },
      status: (value) => {
        status = value;
      },
    }
  );
  return { stdout, stderr, status };
}

function sameResidentInvocation(request, args, kind) {
  return (
    request?.protocolVersion === RESIDENT_HOOK_PROTOCOL_VERSION &&
    request?.kind === kind &&
    typeof request.root === 'string' &&
    JSON.stringify(residentInvocationIdentity(request)) ===
      JSON.stringify(residentInvocationIdentity(args))
  );
}

function snapshotInputPaths(inputs) {
  if (inputs instanceof Map) return [...inputs.keys()];
  return [...(inputs ?? [])]
    .map((entry) => (typeof entry === 'string' ? entry : entry?.path))
    .filter((entry) => typeof entry === 'string');
}

function collectDoctorProject(root, config) {
  const directories = [];
  const files = collectGovernedFiles(root, config, {
    onDirectory: (lexical, real) => directories.push(lexical, real),
  });
  return { files, paths: [...files, ...directories] };
}

async function createResidentDoctorSession(args, config, ts) {
  const { resolveArchitectureSnapshot } = await import('./architecture-scan.mjs');
  const { projectImporterIndex } = await import('./import-graph-projection.mjs');
  const rules = args.projectManifest?.architecture?.rules ?? config.rules;
  const before = collectDoctorProject(args.root, config);
  const beforeLedger = createResidentInputLedger(before.paths);
  const snapshot = resolveArchitectureSnapshot({
    root: args.root,
    config,
    manifest: args.projectManifest,
    rules,
    // Resident doctor is a full-tree snapshot. Do not pass the governed list
    // as a --changed envelope (#212).
    files: [],
    ts,
    args: { ...args, noCache: args.noCache || unsafeCacheDirectoryReason(args.root) !== null },
  });
  const after = collectDoctorProject(args.root, config);
  if (!beforeLedger.matches(after.paths)) return null;
  const resolutionInputs = snapshotInputPaths(snapshot.inputs);
  const ledger = createResidentInputLedger([...after.paths, ...resolutionInputs]);
  if (!ledger.matches([...after.paths, ...resolutionInputs])) return null;
  // Same importer index the cold doctor projects (ADR 0037), built once per snapshot.
  const importGraph = projectImporterIndex(snapshot.facts);
  return { root: args.root, files: after.files, ledger, resolutionInputs, rules, snapshot, importGraph };
}

async function renderResidentDoctor(session, args, config, ts) {
  const { runDoctor } = await import('./doctor-plan.mjs');
  let stdout = '';
  const files = session.files.map((file) =>
    path.resolve(args.root, path.relative(session.root, file))
  );
  runDoctor(args.root, config, files, session.rules, session.snapshot.result.violations, true, {
    configPath: path.isAbsolute(args.config) ? args.config : path.join(args.root, args.config),
    configMissing: !fs.existsSync(
      path.isAbsolute(args.config) ? args.config : path.join(args.root, args.config)
    ),
    safety: session.snapshot.result.safety,
    ts,
    parseHealth: session.snapshot.result.parseHealth,
    completeness: session.snapshot.result.completeness,
    architectureFacts: { importGraph: session.importGraph },
    writeJson: (value) => {
      stdout += `${value}\n`;
    },
  });
  const result = session.snapshot.result;
  return {
    ...WARM_ANSWER,
    snapshotReuse: true,
    analysisIdentity: {
      policyHash: result.policyHash,
      resolverIdentity: result.resolverIdentity,
      factsHash: result.factsHash,
      candidateTreeHash: result.candidateTreeHash,
    },
    status: 0,
    stdout,
    stderr: '',
  };
}

/**
 * Nothing heavy loads until the first request. `loadEngine` builds the engine again when a
 * project file it was built from changed. A changed contract or TypeScript library is loaded
 * for the life of the process, so this server then gives the endpoint to another one.
 */
export async function startResidentHookControl({
  args,
  config,
  contractStale,
  evaluateHook,
  launcher,
  loadEngine,
}) {
  let doctorSession;
  let doctorRefresh;
  const freshDoctorSession = async (ts, identity) => {
    const isFresh = () => doctorSession?.identity === identity && doctorSession.ledger.matches();
    if (!isFresh()) {
      doctorSession = undefined;
      doctorRefresh ??= createResidentDoctorSession(args, config, ts)
        .then((session) => session && { ...session, identity })
        .finally(() => {
          doctorRefresh = undefined;
        });
      doctorSession = await doctorRefresh;
    }
    return isFresh() ? doctorSession : null;
  };
  return startResidentHookServer({
    endpoint: residentHookEndpoint({
      root: args.root,
      config: args.config,
      manifest: args.manifest,
      tsconfig: args.tsconfig,
      launcher,
    }),
    async handle(request, retire) {
      const current = contractStale() ? null : await loadEngine();
      if (!current?.library.matches()) {
        retire();
        return FALLBACK;
      }
      const { engine, identity } = current;
      if (sameResidentInvocation(request, args, 'hook')) {
        const result = await answerHook(evaluateHook, engine, args, config, request);
        return { ...WARM_ANSWER, environmentIdentity: identity, ...result };
      }
      if (
        !sameResidentInvocation(request, args, 'doctor') ||
        JSON.stringify(request.environment) !== JSON.stringify(residentDoctorEnvironment())
      ) {
        return FALLBACK;
      }
      const session = await freshDoctorSession(engine.ts, identity);
      if (!session) return FALLBACK;
      const response = await renderResidentDoctor(
        session,
        {
          ...args,
          root: request.root,
          config: request.config,
          manifest: request.manifest ?? undefined,
          tsconfig: request.tsconfig ?? undefined,
        },
        config,
        engine.ts
      );
      return session.ledger.matches() ? response : FALLBACK;
    },
  });
}
