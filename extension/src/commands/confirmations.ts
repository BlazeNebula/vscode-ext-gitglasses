// Confirmation text for destructive git operations. Every builder returns the
// modal message plus a detail line that states the exact git operation, so the
// user always sees what will run before proceeding. Pure: no vscode imports,
// only the injected translator, so tests can assert the exact strings.

import { shortSha } from '@gitglasses/protocol/sha';
import { t } from '../system/l10n';

export interface Confirmation {
  message: string;
  detail: string;
}

export function confirmResetHard(branch: string, ref: string): Confirmation {
  return {
    message: t("Hard reset '{0}' to {1}?", branch, ref),
    detail: t(
      "git reset --hard {0}\n\nDiscards all staged and working tree changes and moves '{1}' to {2}.",
      ref,
      branch,
      ref,
    ),
  };
}

export function confirmMerge(ref: string, intoBranch: string): Confirmation {
  return {
    message: t("Merge {0} into '{1}'?", ref, intoBranch),
    detail: t(
      "git merge {0}\n\nCreates a merge commit on '{1}' unless a fast-forward applies.",
      ref,
      intoBranch,
    ),
  };
}

export function confirmRebase(branch: string, upstream: string): Confirmation {
  return {
    message: t("Rebase '{0}' onto {1}?", branch, upstream),
    detail: t(
      "git rebase {0}\n\nReplays the commits of '{1}' onto {2}; commit shas change.",
      upstream,
      branch,
      upstream,
    ),
  };
}

export function confirmCherryPick(shas: readonly string[]): Confirmation {
  const short = shas.map(shortSha);
  const plural = shas.length !== 1;
  return {
    message: plural
      ? t('Cherry-pick {0} commits?', shas.length)
      : t('Cherry-pick commit {0}?', short[0]),
    detail: plural
      ? t(
          'git cherry-pick {0}\n\nApplies the changes onto the current branch as new commits.',
          short.join(' '),
        )
      : t(
          'git cherry-pick {0}\n\nApplies the change onto the current branch as a new commit.',
          short.join(' '),
        ),
  };
}

export function confirmRevert(shas: readonly string[]): Confirmation {
  const short = shas.map(shortSha);
  const plural = shas.length !== 1;
  return {
    message: plural ? t('Revert {0} commits?', shas.length) : t('Revert commit {0}?', short[0]),
    detail: plural
      ? t('git revert {0}\n\nCreates new commits that undo the selected changes.', short.join(' '))
      : t('git revert {0}\n\nCreates a new commit that undoes the change.', short.join(' ')),
  };
}

export function confirmBranchDelete(name: string): Confirmation {
  return {
    message: t("Delete branch '{0}'?", name),
    detail: t('git branch -d {0}', name),
  };
}

export function confirmBranchForceDelete(name: string): Confirmation {
  return {
    message: t("Force delete branch '{0}'?", name),
    detail: t(
      'git branch -D {0}\n\nThe branch is not fully merged; its commits may be lost.',
      name,
    ),
  };
}

export function confirmStashDrop(index: number, message: string): Confirmation {
  return {
    message: t('Drop {0}?', `stash@{${index}}`),
    detail: t('git stash drop {0}\n\n{1}', `stash@{${index}}`, message),
  };
}

export function confirmWorktreeRemove(path: string): Confirmation {
  return {
    message: t('Remove worktree at {0}?', path),
    detail: t('git worktree remove {0}', path),
  };
}

export function confirmWorktreeForceRemove(path: string): Confirmation {
  return {
    message: t('Force remove worktree at {0}?', path),
    detail: t(
      'git worktree remove --force {0}\n\nRemoves the worktree even if it has modified or untracked files.',
      path,
    ),
  };
}

/**
 * Names the repository a confirmation's operation runs in: the question ends
 * with it and the detail leads with the repository's path, so a workspace
 * with several repositories never leaves the target implicit.
 */
export function inRepository(
  confirmation: Confirmation,
  repo: { name: string; rootPath: string },
): Confirmation {
  const message = confirmation.message.endsWith('?')
    ? t('{0} in {1}?', confirmation.message.slice(0, -1), repo.name)
    : t('{0} ({1})', confirmation.message, repo.name);
  return { message, detail: t('Repository: {0}\n\n{1}', repo.rootPath, confirmation.detail) };
}
