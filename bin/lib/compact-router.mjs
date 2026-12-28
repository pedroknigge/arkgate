/**
 * Edits of a compact AGENTS.md router that keep the text of the user.
 */
import { agentProjectionBlockForRoot, compactAgentInstructions } from './ci-and-commands.mjs';

const MANAGED_BLOCK =
  /<!--\s*arkgate:agent-projection:begin\b[^>]*-->[\s\S]*?<!--\s*arkgate:agent-projection:end\s*-->/i;

const skillsCommandEnd = (host) =>
  `--install-agent-gates --skills-only --tools ${host === 'none' ? '<host>' : host}\``;

/**
 * AGENTS.md of host `from` as the router of host `to`, or null when it is not the router of
 * `from`. Text that differs from the template stays: only the marker, the managed block, and the
 * lines that name the host change.
 */
export function withCompactHost(text, root, from, to) {
  if (text === compactAgentInstructions(root, from)) return compactAgentInstructions(root, to);
  const marker = `<!-- arkgate:compact-router host=${from} -->`;
  if (!text.includes(marker)) return null;
  const host = to === 'none' ? null : to;
  const block = agentProjectionBlockForRoot(root, { host, profile: 'compact' }).trimEnd();
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  return text
    .replace(marker, () => `<!-- arkgate:compact-router host=${to} -->`)
    .replace(MANAGED_BLOCK, () => block.replaceAll('\n', eol))
    .replace(`The selected host is \`${from}\`.`, () => `The selected host is \`${to}\`.`)
    .replace(skillsCommandEnd(from), () => skillsCommandEnd(to));
}

/** AGENTS.md without its selected host, or null when it is not the router of that host. */
export const withoutCompactHost = (text, root, host) => withCompactHost(text, root, host, 'none');
