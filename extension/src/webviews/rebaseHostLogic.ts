import { t } from '../system/l10n';

// Pure decisions of the rebase editor host: whether the working tree needs
// stashing, what to tell the user about it, and whether a plan being edited
// still describes the branch. No vscode imports, so vitest covers it.

/** What the open plan was made against. */
export interface RebaseSession {
  upstream: string;
  branch: string;
  /** HEAD and the upstream commit when the plan was made. */
  headSha: string;
  upstreamSha: string;
  /** Uncommitted changes are stashed and restored around the rebase. */
  autoStash: boolean;
}

interface WorkingTreeStatus {
  staged: readonly unknown[];
  unstaged: readonly unknown[];
}

/** Uncommitted changes to tracked files, which `git rebase` refuses to run
 *  over. Untracked files do not count: git leaves them alone. */
export function isDirty(status: WorkingTreeStatus): boolean {
  return status.staged.length > 0 || status.unstaged.length > 0;
}

export function autoStashPrompt(status: WorkingTreeStatus): { message: string; detail: string } {
  const count = status.staged.length + status.unstaged.length;
  const files = count === 1 ? t('{0} changed file', count) : t('{0} changed files', count);
  return {
    message: t('You have uncommitted changes.'),
    detail: t(
      '{0}. A rebase needs a clean working tree. GitGlasses can stash the changes, rebase, and restore them afterwards (git rebase --autostash). If they conflict with the rebased branch, they stay in the stash.',
      files,
    ),
  };
}

/** Why a plan no longer matches the branch, or undefined when it still does.
 *  `preview` is a fresh rebase/preview for the same upstream. */
export function staleReason(
  session: RebaseSession,
  preview: { headSha: string; upstreamSha: string },
): string | undefined {
  const reasons: string[] = [];
  if (preview.headSha !== session.headSha) {
    reasons.push(
      t(
        "'{0}' moved from {1} to {2}",
        session.branch,
        session.headSha.slice(0, 7),
        preview.headSha.slice(0, 7),
      ),
    );
  }
  if (preview.upstreamSha !== session.upstreamSha) {
    reasons.push(
      t(
        '{0} moved from {1} to {2}',
        session.upstream,
        session.upstreamSha.slice(0, 7),
        preview.upstreamSha.slice(0, 7),
      ),
    );
  }
  return reasons.length === 0 ? undefined : t('{0} since this plan was made.', reasons.join('; '));
}

/** What to tell the user when a rebase finished but git could not put the
 *  changes it stashed first back on top (it keeps them as stash@{0}).
 *  `conflicted` are the files the attempt left in conflict. */
export function autoStashKeptWarning(conflicted: readonly string[]): string {
  const stashName = 'stash@{0}';
  if (conflicted.length === 0) {
    return t(
      'GitGlasses: the rebase completed, but your uncommitted changes could not be restored. They are kept in {0}; apply it when you are ready.',
      stashName,
    );
  }
  const shown = conflicted.slice(0, 3).join(', ');
  const more = conflicted.length > 3 ? t(' and {0} more', conflicted.length - 3) : '';
  return t(
    'GitGlasses: the rebase completed, but your uncommitted changes conflict with it ({0}). Resolve the conflicts, then drop {1}, which still holds the changes.',
    shown + more,
    stashName,
  );
}
