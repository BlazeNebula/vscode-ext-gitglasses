// What the commit graph's context menus do: commit actions on rows, branch
// and tag actions on ref chips, and stash and working-tree actions on the
// synthetic rows. Every mutation is checked against the engine's capabilities
// (Restricted Mode, engines without the git CLI) and against unresolved
// conflicts before it runs, and asks before anything destructive. Renaming,
// deleting and pushing a branch and creating, pushing and deleting a tag run
// the same flows as the Branches and Tags views.

import * as vscode from 'vscode';
import type { GraphRef, GraphRow } from '@gitglasses/protocol';
import { shortSha } from '@gitglasses/protocol/sha';
import { EngineClient } from '@gitglasses/rpc';
import { isMethodAvailable, unavailableMessage } from '../engine/capabilityGate';
import {
  confirmCherryPick,
  confirmMerge,
  confirmResetHard,
  confirmRevert,
  confirmStashDrop,
} from '../commands/confirmations';
import { confirmDestructive, errorMessage, setStatus, showConflictGuidance } from '../commands/ui';
import { t } from '../system/l10n';
import { allowedDespiteConflicts } from '../commands/conflictGuard';
import type { GraphActionId, WebviewToHostMessage } from '../../webviews-src/graph/ipc';
import { localNameFor } from './graphHostLogic';
import { reportIfStopped } from '../sync/syncCommands';
import type { LogFn } from '../views/errorReport';
import {
  createTag,
  deleteBranch,
  deleteTag,
  pushBranch,
  pushTag,
  renameBranch,
} from '../views/refOperations';

export type RefActionId = Extract<WebviewToHostMessage, { type: 'refAction' }>['action'];

export interface GraphActionContext {
  engine: EngineClient;
  repoId: string;
  log: LogFn;
  openRebase(upstream: string): void | Promise<void>;
}

const ROW_LABELS: Record<GraphActionId, string> = {
  createBranch: 'create branch',
  createTag: 'create tag',
  switchDetached: 'switch',
  cherryPick: 'cherry-pick',
  revert: 'revert',
  reset: 'reset',
  merge: 'merge',
  rebase: 'rebase',
  stashChanges: 'stash',
  stashApply: 'apply stash',
  stashPop: 'pop stash',
  stashDrop: 'drop stash',
  openScm: 'open Source Control',
};

const REF_LABELS: Record<RefActionId, string> = {
  checkout: 'check out',
  merge: 'merge',
  rebase: 'rebase',
  createBranch: 'create branch',
  rename: 'rename branch',
  delete: 'delete branch',
  push: 'push',
  pushTag: 'push tag',
  deleteTag: 'delete tag',
};

// Engine method each action leads with, for capability gating.
const ROW_METHODS: Record<GraphActionId, string | undefined> = {
  createBranch: 'mutate/branchCreate',
  createTag: 'tag/create',
  switchDetached: 'mutate/switch',
  cherryPick: 'mutate/cherryPick',
  revert: 'mutate/revert',
  reset: 'mutate/reset',
  merge: 'mutate/merge',
  rebase: 'rebase/start',
  stashChanges: 'stash/push',
  stashApply: 'stash/apply',
  stashPop: 'stash/apply',
  stashDrop: 'stash/drop',
  openScm: undefined,
};

const REF_METHODS: Record<RefActionId, string> = {
  checkout: 'mutate/switch',
  merge: 'mutate/merge',
  rebase: 'rebase/start',
  createBranch: 'mutate/branchCreate',
  rename: 'branch/rename',
  delete: 'mutate/branchDelete',
  push: 'branch/push',
  pushTag: 'tag/push',
  deleteTag: 'tag/delete',
};

// Operations git refuses while a merge, rebase or cherry-pick is unresolved.
const CONFLICT_GUARDED = new Set<string>([
  'switchDetached',
  'cherryPick',
  'revert',
  'reset',
  'merge',
  'rebase',
  'checkout',
  'stashApply',
  'stashPop',
]);

/** Which kind of row each action belongs to: commit actions never run on the
 *  uncommitted-changes row or a stash (resetting a branch onto a stash's
 *  internal commit is never what was meant). */
function rowKindFor(action: GraphActionId): GraphRow['kind'] | undefined {
  switch (action) {
    case 'stashApply':
    case 'stashPop':
    case 'stashDrop':
      return 'stash';
    case 'stashChanges':
    case 'openScm':
      return undefined;
    default:
      return 'commit';
  }
}

function gate(engine: EngineClient, method: string | undefined, label: string): boolean {
  const caps = engine.capabilities();
  if (method === undefined || isMethodAvailable(caps, method)) return true;
  void vscode.window.showWarningMessage(
    t('GitGlasses: cannot {0}. {1}.', t(label), unavailableMessage(caps)),
  );
  return false;
}

async function currentBranch(
  ctx: GraphActionContext,
): Promise<{ name: string; detached: boolean }> {
  const { head } = await ctx.engine.request('repo/state', { repoId: ctx.repoId });
  return { name: head.detached || !head.branch ? 'HEAD' : head.branch, detached: head.detached };
}

/** Runs a row action. `kinds` maps every sha the graph showed to its row kind;
 *  shas of another kind than the action needs are refused. */
export async function runRowAction(
  ctx: GraphActionContext,
  action: GraphActionId,
  shas: string[],
  kinds: ReadonlyMap<string, GraphRow['kind']>,
): Promise<void> {
  const label = ROW_LABELS[action];
  const needed = rowKindFor(action);
  if (needed && (shas.length === 0 || shas.some((sha) => kinds.get(sha) !== needed))) {
    void vscode.window.showWarningMessage(
      t(
        'GitGlasses: cannot {0} here: it applies to {1} only.',
        t(label),
        needed === 'stash' ? t('stashes') : t('commits'),
      ),
    );
    return;
  }
  if (action === 'openScm') {
    await vscode.commands.executeCommand('workbench.view.scm');
    return;
  }
  if (!gate(ctx.engine, ROW_METHODS[action], label)) return;
  if (
    CONFLICT_GUARDED.has(action) &&
    !(await allowedDespiteConflicts(ctx.engine, ctx.repoId, label))
  ) {
    return;
  }
  const { engine, repoId } = ctx;
  const sha = shas[0];
  try {
    switch (action) {
      case 'createBranch':
        await createBranchAt(ctx, sha, shortSha(sha));
        break;
      case 'createTag':
        await createTag(ctx, repoId, { revision: sha, label: shortSha(sha) });
        break;
      case 'switchDetached':
        await engine.request('mutate/switch', { repoId, ref: sha });
        setStatus(t('Checked out {0} (detached HEAD)', shortSha(sha)));
        break;
      case 'cherryPick': {
        // The webview sends selection newest-first; apply oldest-first.
        const ordered = [...shas].reverse();
        if (!(await confirmDestructive(confirmCherryPick(ordered)))) return;
        const { conflicts } = await engine.request('mutate/cherryPick', { repoId, shas: ordered });
        if (conflicts) showConflictGuidance('Cherry-pick');
        else
          setStatus(
            ordered.length === 1
              ? t('Cherry-picked {0} commit', ordered.length)
              : t('Cherry-picked {0} commits', ordered.length),
          );
        break;
      }
      case 'revert': {
        if (!(await confirmDestructive(confirmRevert(shas)))) return;
        const { conflicts } = await engine.request('mutate/revert', { repoId, shas });
        if (conflicts) showConflictGuidance('Revert');
        else
          setStatus(
            shas.length === 1
              ? t('Reverted {0} commit', shas.length)
              : t('Reverted {0} commits', shas.length),
          );
        break;
      }
      case 'reset':
        await resetTo(ctx, sha);
        break;
      case 'merge':
        await mergeRef(ctx, sha, shortSha(sha));
        break;
      case 'rebase':
        // Opens the interactive rebase editor with this commit as the
        // upstream; the rebase runs from there.
        await ctx.openRebase(sha);
        break;
      case 'stashChanges':
        await stashChanges(ctx);
        break;
      case 'stashApply':
      case 'stashPop':
      case 'stashDrop':
        await stashAction(ctx, action, sha);
        break;
    }
  } catch (error) {
    // A merge, cherry-pick, revert or rebase that git stopped half-way
    // offers to continue, skip or abort it instead.
    if (reportIfStopped(error)) return;
    void vscode.window.showErrorMessage(
      t('GitGlasses: {0} failed: {1}', t(label), errorMessage(error)),
    );
  }
}

/** Runs a ref-chip action on `ref`, which points at `sha`. */
export async function runRefAction(
  ctx: GraphActionContext,
  action: RefActionId,
  ref: GraphRef,
  sha: string,
): Promise<void> {
  const label = REF_LABELS[action];
  if (!gate(ctx.engine, REF_METHODS[action], label)) return;
  if (
    CONFLICT_GUARDED.has(action) &&
    !(await allowedDespiteConflicts(ctx.engine, ctx.repoId, label))
  ) {
    return;
  }
  const { repoId } = ctx;
  try {
    switch (action) {
      case 'checkout':
        await checkoutRef(ctx, ref);
        break;
      case 'merge':
        await mergeRef(ctx, ref.name, ref.name);
        break;
      case 'rebase':
        await ctx.openRebase(ref.name);
        break;
      case 'createBranch':
        await createBranchAt(ctx, sha, ref.name);
        break;
      case 'rename':
        await renameBranch(ctx, repoId, ref.name);
        break;
      case 'delete':
        await deleteBranch(ctx, repoId, ref.name);
        break;
      case 'push':
        await pushBranch(ctx, repoId, { name: ref.name, upstream: ref.upstream?.name });
        break;
      case 'pushTag':
        await pushTag(ctx, repoId, ref.name);
        break;
      case 'deleteTag':
        await deleteTag(ctx, repoId, ref.name);
        break;
    }
  } catch (error) {
    // A merge, cherry-pick, revert or rebase that git stopped half-way
    // offers to continue, skip or abort it instead.
    if (reportIfStopped(error)) return;
    void vscode.window.showErrorMessage(
      t('GitGlasses: {0} failed: {1}', t(label), errorMessage(error)),
    );
  }
}

async function createBranchAt(ctx: GraphActionContext, sha: string, at: string): Promise<void> {
  const name = await vscode.window.showInputBox({
    prompt: t('Branch name (created at {0})', at),
    validateInput: (value) => (value.trim() ? undefined : t('Branch name is required')),
  });
  if (!name?.trim()) return;
  const createAndSwitchLabel = t('Create and Switch');
  const mode = await vscode.window.showQuickPick([t('Create'), createAndSwitchLabel], {
    placeHolder: t("Create '{0}' at {1}", name.trim(), at),
  });
  if (!mode) return;
  await ctx.engine.request('mutate/branchCreate', {
    repoId: ctx.repoId,
    name: name.trim(),
    startPoint: sha,
    checkout: mode === createAndSwitchLabel,
  });
  setStatus(t("Created branch '{0}' at {1}", name.trim(), at));
}

async function mergeRef(ctx: GraphActionContext, ref: string, label: string): Promise<void> {
  const branch = await currentBranch(ctx);
  if (!(await confirmDestructive(confirmMerge(label, branch.name)))) return;
  const { conflicts } = await ctx.engine.request('mutate/merge', { repoId: ctx.repoId, ref });
  if (conflicts) showConflictGuidance('Merge');
  else setStatus(t("Merged {0} into '{1}'", label, branch.name));
}

async function resetTo(ctx: GraphActionContext, sha: string): Promise<void> {
  const branch = (await currentBranch(ctx)).name;
  const mode = await vscode.window.showQuickPick(
    [
      { label: t('Soft'), description: t('keep index and working tree'), mode: 'soft' as const },
      {
        label: t('Mixed'),
        description: t('reset index, keep working tree'),
        mode: 'mixed' as const,
      },
      {
        label: t('Hard'),
        description: t('discard index and working tree changes'),
        mode: 'hard' as const,
      },
    ],
    { placeHolder: t("Reset '{0}' to {1}", branch, shortSha(sha)) },
  );
  if (!mode) return;
  if (
    mode.mode === 'hard' &&
    !(await confirmDestructive(confirmResetHard(branch, shortSha(sha))))
  ) {
    return;
  }
  await ctx.engine.request('mutate/reset', { repoId: ctx.repoId, ref: sha, mode: mode.mode });
  setStatus(t("Reset '{0}' to {1} ({2})", branch, shortSha(sha), mode.mode));
}

async function checkoutRef(ctx: GraphActionContext, ref: GraphRef): Promise<void> {
  const { engine, repoId } = ctx;
  if (ref.kind === 'remote') {
    // A remote branch checks out as a local branch tracking it, or switches
    // to that local branch when it already exists.
    const refs = await engine.request('refs/list', { repoId });
    const local = localNameFor(
      ref.name,
      refs.remotes.map((remote) => remote.name),
    );
    if (refs.branches.some((branch) => branch.name === local)) {
      await engine.request('mutate/switch', { repoId, ref: local });
      setStatus(t("Switched to '{0}'", local));
      return;
    }
    await engine.request('mutate/branchCreate', {
      repoId,
      name: local,
      startPoint: ref.name,
      checkout: true,
    });
    setStatus(t("Created '{0}' tracking '{1}'", local, ref.name));
    return;
  }
  await engine.request('mutate/switch', { repoId, ref: ref.name });
  setStatus(
    ref.kind === 'tag'
      ? t('Checked out {0} (detached HEAD)', ref.name)
      : t("Switched to '{0}'", ref.name),
  );
}

async function stashChanges(ctx: GraphActionContext): Promise<void> {
  const message = await vscode.window.showInputBox({ prompt: t('Stash message (optional)') });
  if (message === undefined) return;
  const untracked = await vscode.window.showQuickPick(
    [
      { label: t('Tracked Changes'), includeUntracked: false },
      { label: t('Tracked and Untracked Changes'), includeUntracked: true },
    ],
    { placeHolder: t('What to stash') },
  );
  if (!untracked) return;
  await ctx.engine.request('stash/push', {
    repoId: ctx.repoId,
    message: message.trim() || undefined,
    includeUntracked: untracked.includeUntracked,
  });
  setStatus(t('Stashed changes'));
}

async function stashAction(
  ctx: GraphActionContext,
  action: 'stashApply' | 'stashPop' | 'stashDrop',
  sha: string,
): Promise<void> {
  const { engine, repoId } = ctx;
  // Stash indices shift as entries come and go; resolve this one now.
  const { entries } = await engine.request('stash/list', { repoId });
  const entry = entries.find((candidate) => candidate.sha === sha);
  if (!entry) {
    void vscode.window.showWarningMessage(t('GitGlasses: that stash no longer exists.'));
    return;
  }
  if (action === 'stashDrop') {
    if (!(await confirmDestructive(confirmStashDrop(entry.index, entry.message)))) return;
    await engine.request('stash/drop', { repoId, index: entry.index });
    setStatus(t('Dropped stash@{0}', entry.index));
    return;
  }
  const pop = action === 'stashPop';
  const { conflicts } = await engine.request('stash/apply', { repoId, index: entry.index, pop });
  if (conflicts) showConflictGuidance('Stash apply');
  else setStatus(pop ? t('Popped stash@{0}', entry.index) : t('Applied stash@{0}', entry.index));
}
