#!/usr/bin/env node
/** Check half of the release-truth generate/check pair — exits 1 on drift. */
import { runReleaseTruth } from './generate-release-truth.mjs';

process.exit(await runReleaseTruth({ check: true }));
