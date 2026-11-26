// Pure text and decisions for push, pull, fetch and for operations that stop
// half-way (no vscode imports): what a git failure means for the user and
// which next steps to offer, from the GitErrorData the engine attaches.

import type { GitErrorData, SequencerOperation } from '@gitglasses/protocol';
import { t } from '../system/l10n';

/** The GitErrorData an engine error carries, if any. */
export function gitErrorData(error: unknown): GitErrorData | undefined {
  const data = (error as { data?: unknown } | undefined)?.data;
  if (typeof data !== 'object' || data === null) return undefined;
  return typeof (data as { kind?: unknown }).kind === 'string' ? (data as GitErrorData) : undefined;
}

/** git's own words from an engine error, without the noise around them:
 *  the "git push failed (128):" prefix, hints, and the askpass shim's
 *  complaint about a prompt that was not answered. */
export function gitMessage(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error);
  const body = raw.replace(/^git [\w-]+(?: --?[\w-]+)? failed \(-?\d+\): /, '');
  const lines = body
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(
      (line) =>
        line !== '' &&
        !line.startsWith('hint:') &&
        !line.startsWith('[GNUPG:]') &&
        !/unable to read askpass response/.test(line),
    );
  const text = lines.join(' ');
  return text.length > 400 ? `${text.slice(0, 397)}…` : text || raw;
}

const OPERATION_LABELS: Record<Exclude<SequencerOperation, 'none'>, string> = {
  merge: 'Merge',
  rebase: 'Rebase',
  'cherry-pick': 'Cherry-pick',
  revert: 'Revert',
};

export function operationLabel(operation: SequencerOperation | undefined): string | undefined {
  return operation && operation !== 'none' ? OPERATION_LABELS[operation] : undefined;
}

/** A next step offered with a failure. */
export type FailureAction =
  'retry' | 'showLog' | 'pull' | 'publish' | 'continue' | 'skip' | 'abort' | 'openConflicts';

export interface FailurePresentation {
  message: string;
  actions: { label: string; action: FailureAction }[];
  /** The user dismissed a prompt: there is nothing to report. */
  silent: boolean;
}

const SHOW_LOG = { label: 'Show Log', action: 'showLog' as const };
const RETRY = { label: 'Retry', action: 'retry' as const };

/** The continue/skip/abort steps for an operation left in progress. */
export function operationActions(
  operation: SequencerOperation | undefined,
  options: { canContinue?: boolean } = {},
): FailurePresentation['actions'] {
  const name = operationLabel(operation);
  if (!name) return [];
  const actions: FailurePresentation['actions'] = [];
  if (options.canContinue !== false) actions.push({ label: t('Continue'), action: 'continue' });
  if (operation !== 'merge') actions.push({ label: t('Skip Commit'), action: 'skip' });
  actions.push({ label: t('Abort {0}', t(name)), action: 'abort' });
  return actions;
}

/**
 * What to tell the user about a failed `label` (Push, Pull, Commit, …) and
 * which next steps to offer. `canRetry` says whether the caller can run the
 * same action again.
 */
export function describeFailure(
  label: string,
  error: unknown,
  options: { canRetry?: boolean } = {},
): FailurePresentation {
  const data = gitErrorData(error);
  const where = data?.host ?? t('the remote');
  const retry = options.canRetry ? [{ ...RETRY, label: t(RETRY.label) }] : [];
  const showLog = { ...SHOW_LOG, label: t(SHOW_LOG.label) };
  const stoppedName = operationLabel(data?.operation);
  const stoppedIn = stoppedName === undefined ? undefined : t(stoppedName);
  const present = (
    message: string,
    actions: FailurePresentation['actions'],
  ): FailurePresentation => ({ message, actions, silent: false });

  if (data?.sshProgram === 'plink' && data.kind !== 'cancelled') {
    return present(
      t(
        "{0} failed: git uses PuTTY's plink for ssh, and plink cannot ask for passwords or passphrases here. Load your key into Pageant, or let git use OpenSSH.",
        label,
      ),
      [...retry, showLog],
    );
  }
  switch (data?.kind) {
    case 'cancelled':
      // Dismissing a prompt is the user's own choice, so there is nothing to
      // report, unless git stopped half-way because of it: the operation is
      // still in progress and waits to be finished or abandoned.
      if (stoppedIn) {
        return present(
          t(
            '{0} stopped before its commit was made: a prompt it needed, such as a signing passphrase, was dismissed. Continue to be asked again, or abort the {1}.',
            stoppedIn,
            stoppedIn.toLowerCase(),
          ),
          [...operationActions(data.operation), showLog],
        );
      }
      return { message: t('{0} cancelled.', label), actions: [], silent: true };
    case 'auth':
      return present(
        data.partialClone
          ? t(
              '{0} did not accept the credentials needed to download objects this partial clone left out.',
              where,
            )
          : t('{0} failed: {1} did not accept the credentials.', label, where),
        [...retry, showLog],
      );
    case 'hostKey':
      return present(
        t(
          "{0} failed: the ssh host key of {1} could not be verified. If the server's key changed on purpose, remove its old entry from known_hosts; otherwise do not connect.",
          label,
          where,
        ),
        [showLog],
      );
    case 'publickey':
      return present(
        t(
          '{0} failed: the ssh server accepted none of your keys. Add your key to ssh-agent, or register it with the server.',
          label,
        ),
        [...retry, showLog],
      );
    case 'signing':
      return present(
        t(
          '{0} failed: the commit could not be signed. For a gpg key with a passphrase, set up a graphical pinentry (pinentry-program in gpg-agent.conf) or unlock the key in gpg-agent; for an ssh key, add it to ssh-agent.',
          label,
        ),
        [...operationActions(data.operation), ...(data.operation ? [] : retry), showLog],
      );
    case 'rejected':
      return present(
        t(
          '{0} was rejected: the remote branch has commits you do not have. Pull them, then push again.',
          label,
        ),
        [{ label: t('Pull'), action: 'pull' }, showLog],
      );
    case 'noUpstream':
      return present(
        t('{0} failed: the branch tracks no remote branch. Publish it first.', label),
        [{ label: t('Publish Branch'), action: 'publish' }],
      );
    case 'noRemote':
      return present(
        t(
          'This repository has no remote to publish to. Add one with `git remote add`, then try again.',
        ),
        [],
      );
    case 'network':
      return present(t('{0} failed: could not reach {1}.', label, where), [...retry, showLog]);
    case 'timeout':
      return present(t('{0} took too long and was stopped.', label), [...retry, showLog]);
    case 'divergent':
      return present(t('{0} failed: your branch and its remote branch have diverged.', label), [
        { label: t('Pull'), action: 'pull' },
        showLog,
      ]);
    case 'emptyCommit':
      return present(
        t(
          '{0} stopped: the commit is already applied, so picking it would change nothing.',
          stoppedIn ?? label,
        ),
        [...operationActions(data.operation, { canContinue: false }), showLog],
      );
    default:
      break;
  }
  if (stoppedIn) {
    return present(t('{0} stopped: {1}', stoppedIn, gitMessage(error)), [
      ...operationActions(data?.operation),
      showLog,
    ]);
  }
  return present(t('{0} failed: {1}', label, gitMessage(error)), [...retry, showLog]);
}

/** A way to reconcile a diverged branch, as the pull picker offers it. */
export interface PullChoice {
  label: string;
  description: string;
  detail?: string;
  strategy: 'merge' | 'rebase' | 'ff-only';
  remember: boolean;
}

/** The choices offered when a pull found the branches diverged. */
export function divergedPullChoices(): PullChoice[] {
  return [
    {
      label: t('$(git-merge) Merge'),
      description: 'git pull --no-rebase',
      detail: t('Combine both histories with a merge commit.'),
      strategy: 'merge',
      remember: false,
    },
    {
      label: t('$(git-commit) Rebase'),
      description: 'git pull --rebase',
      detail: t('Replay your commits on top of the remote branch.'),
      strategy: 'rebase',
      remember: false,
    },
    {
      label: t('Always Merge in This Repository'),
      description: t('sets pull.rebase false'),
      strategy: 'merge',
      remember: true,
    },
    {
      label: t('Always Rebase in This Repository'),
      description: t('sets pull.rebase true'),
      strategy: 'rebase',
      remember: true,
    },
  ];
}

/** The pull variants the Git Commands palette offers. */
export function pullVariants(): (Omit<PullChoice, 'strategy'> & {
  strategy?: PullChoice['strategy'];
})[] {
  return [
    {
      label: t('Pull'),
      description: 'git pull --autostash',
      detail: t("Uses the repository's configured way of reconciling a diverged branch."),
      remember: false,
    },
    {
      label: t('Pull (Merge)'),
      description: 'git pull --no-rebase',
      strategy: 'merge',
      remember: false,
    },
    {
      label: t('Pull (Rebase)'),
      description: 'git pull --rebase',
      strategy: 'rebase',
      remember: false,
    },
    {
      label: t('Pull (Fast-forward Only)'),
      description: 'git pull --ff-only',
      detail: t('Stops instead of merging or rebasing when the branches diverged.'),
      strategy: 'ff-only',
      remember: false,
    },
  ];
}
