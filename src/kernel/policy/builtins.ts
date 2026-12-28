/**
 * Built-in architectural policy helpers.
 */

import type { Policy, PolicyViolation } from './types';
import type { IntentRelationship } from '../intent';
import type { GraphEdge } from '../graph';
import type { ArchitectureProfile } from '../layers';
import { definePolicy } from './definePolicy';

export interface LayerFlowRule {
  from: string;
  to: string;
  allowed: boolean;
  message?: string;
  /** File-path slice wall. Intent names cannot place a slice, so this policy skips it. */
  peerIsolation?: boolean;
}

export interface LayerPolicyOptions {
  name?: string;
  severity?: 'hard' | 'soft';
  /** Prefix rules — e.g. { from: 'Domain', to: 'Adapter', allowed: false } */
  rules: LayerFlowRule[];
  resolveLayer?: (name: string) => string | undefined;
}

function defaultLayerOf(name: string): string {
  const dot = name.indexOf('.');
  return dot >= 0 ? name.slice(0, dot) : name;
}

function resolveLayer(name: string, options: LayerPolicyOptions): string {
  return options.resolveLayer?.(name) ?? defaultLayerOf(name);
}

function sameNames(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((name, index) => name === right[index]);
}

function sameRules(left: readonly LayerFlowRule[], right: readonly LayerFlowRule[]): boolean {
  return (
    left.length === right.length &&
    left.every((rule, index) => {
      const other = right[index];
      return (
        rule.from === other.from &&
        rule.to === other.to &&
        rule.allowed === other.allowed &&
        rule.message === other.message &&
        rule.peerIsolation === other.peerIsolation
      );
    })
  );
}

/**
 * Create a policy that enforces layer-crossing rules on graph edges or intent relationships.
 */
export function defineLayerPolicy<Context extends { edges?: GraphEdge[]; relationships?: IntentRelationship[] }>(
  options: LayerPolicyOptions
): Policy<Context> {
  const name = options.name ?? 'Layer isolation';
  const severity = options.severity ?? 'hard';

  /** `names` is a flat list of from, to pairs. */
  const evaluate = (names: readonly string[]) => {
    const denied = options.rules.filter((rule) => !rule.allowed && !rule.peerIsolation);
    const violations: PolicyViolation[] = [];
    for (let index = 0; index < names.length; index += 2) {
      const from = names[index];
      const to = names[index + 1];
      const fromLayer = resolveLayer(from, options);
      const toLayer = resolveLayer(to, options);
      for (const rule of denied) {
        if (rule.from !== fromLayer || rule.to !== toLayer) continue;
        violations.push({
          policyName: name,
          severity,
          message:
            rule.message ??
            `Layer violation: ${from} (${fromLayer}) must not relate to ${to} (${toLayer})`,
        });
      }
    }
    return violations;
  };

  // The bus checks every publish, but declared relationships change only while the app
  // wires itself. Keep the last verdict and recompute when an input really differs.
  let last:
    | { names: string[]; rules: LayerFlowRule[]; violations: PolicyViolation[] }
    | undefined;

  return definePolicy<Context>({
    name,
    severity,
    tags: ['layer'],
    check: (ctx) => {
      // Only architectural dependencies — not observed event flows (Domain→Application consumers).
      const names: string[] = [];
      for (const edge of ctx.edges ?? []) {
        if (edge.kind === 'declared' || edge.kind === 'produces') names.push(edge.from, edge.to);
      }
      for (const relationship of ctx.relationships ?? []) {
        if (relationship.kind === 'dependsOn') names.push(relationship.from, relationship.to);
      }
      if (!last || !sameNames(last.names, names) || !sameRules(last.rules, options.rules)) {
        const rules = options.rules.map((rule) => ({ ...rule }));
        last = { names, rules, violations: evaluate(names) };
      }
      return last.violations.length > 0 ? last.violations.map((v) => ({ ...v })) : true;
    },
  });
}

/** True when a policy requires graph/registry context to enforce layer rules. */
export function isLayerPolicy(policy: Policy): boolean {
  return policy.tags?.includes('layer') ?? false;
}

/** Preset architectural policy factories. */
export const architecturalPolicies = {
  /**
   * @deprecated Use cleanArchitectureMatrix() for full layer rules.
   * Blocks Domain → Adapter declared dependencies only.
   */
  layerIsolation(): Policy<{ edges?: GraphEdge[]; relationships?: IntentRelationship[] }> {
    return architecturalPolicies.cleanArchitectureMatrix();
  },

  /**
   * Clean-architecture dependency matrix (declared dependsOn / declared edges only).
   * Does not block observed event flows (Domain events consumed by Application).
   */
  cleanArchitectureMatrix(): Policy<{
    edges?: GraphEdge[];
    relationships?: IntentRelationship[];
  }> {
    return defineLayerPolicy({
      name: 'Clean architecture matrix',
      severity: 'hard',
      rules: [
        { from: 'Domain', to: 'Adapter', allowed: false },
        { from: 'Domain', to: 'Application', allowed: false },
        { from: 'Adapter', to: 'Application', allowed: false },
        { from: 'Adapter', to: 'Domain', allowed: false },
      ],
    });
  },
};

export function defineArchitectureProfilePolicy<
  Context extends { edges?: GraphEdge[]; relationships?: IntentRelationship[] },
>(profile: ArchitectureProfile, options: Omit<LayerPolicyOptions, 'rules' | 'resolveLayer'> = {}): Policy<Context> {
  return defineLayerPolicy<Context>({
    name: options.name ?? `${profile.name} layer policy`,
    severity: options.severity ?? 'hard',
    rules: profile.rules,
    resolveLayer: profile.resolveLayer,
  });
}
