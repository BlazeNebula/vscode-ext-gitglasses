// How the Home view words the MCP server's status. Pure, so the wording for
// every state is unit-tested.

import { t } from '../system/l10n';
import type { McpStatus } from './mcpRegistration';

export interface McpStatusSummary {
  /** Beside the section title. */
  description: string;
  /** The first line inside the section. */
  detail: string;
  /** Codicon for that line. */
  icon: string;
  tooltip: string;
}

const WHAT =
  "GitGlasses' MCP server gives AI agents the blame, history, branch comparisons, status " +
  "and diffs of this workspace's repositories, read by the GitGlasses engine.";

function gitLine(gitRoots: readonly string[]): string {
  return gitRoots.length > 0
    ? t('Git runs in: {0}', gitRoots.join(', '))
    : t(
        'Git runs nowhere: repositories are read without running git, so nothing a repository configures can run.',
      );
}

export function mcpStatusSummary(status: McpStatus, gitRoots: readonly string[]): McpStatusSummary {
  switch (status.state) {
    case 'registered': {
      const agents = status.host === 'cursor' ? t("Cursor's agent") : t('agents in VS Code');
      // VS Code starts no MCP server in Restricted Mode; it asks for trust first.
      if (status.host === 'vscode' && !status.trusted) {
        return {
          description: t('available to VS Code agents'),
          detail: t('VS Code starts it once you trust this folder'),
          icon: 'workspace-untrusted',
          tooltip: t(
            "{0}\n\nRegistered with {1}. VS Code starts MCP servers only in a trusted folder, and asks for trust when an agent needs it; git then runs in the workspace's folders.",
            t(WHAT),
            agents,
          ),
        };
      }
      return {
        description:
          status.host === 'cursor'
            ? t("available to Cursor's agent")
            : t('available to VS Code agents'),
        detail:
          gitRoots.length > 0
            ? t('Ready for {0}, with git in this workspace', agents)
            : t('Ready for {0}, read-only without git', agents),
        icon: 'pass',
        tooltip: t(
          '{0}\n\nRegistered with {1}; no setup needed.\n{2}',
          t(WHAT),
          agents,
          gitLine(gitRoots),
        ),
      };
    }
    case 'off':
      return {
        description: t('off'),
        detail: t('Turned off by gitglasses.mcp.enabled'),
        icon: 'circle-slash',
        tooltip: t(
          '{0}\n\nThe editor registration is turned off; agents configured with the commands below still have it.',
          t(WHAT),
        ),
      };
    case 'noFolder':
      return {
        description: t('open a folder'),
        detail: t('Open a folder to give agents its history'),
        icon: 'info',
        tooltip: t('{0}\n\nIt is registered once the window has a folder open.', t(WHAT)),
      };
    case 'noHost':
      return {
        description: t('add it to your agent'),
        detail: t('This editor has no MCP registration; add it below'),
        icon: 'info',
        tooltip: t(
          "{0}\n\nThis editor cannot register MCP servers for its agents (VS Code 1.101 or newer and Cursor can). Add it to an agent's own configuration below.",
          t(WHAT),
        ),
      };
    case 'unavailable':
      return {
        description: t('unavailable'),
        detail: t('Not available: {0}', status.reason),
        icon: 'warning',
        tooltip: t(
          '{0}\n\nIt cannot start: {1}. See the GitGlasses output for details.',
          t(WHAT),
          status.reason,
        ),
      };
  }
}
