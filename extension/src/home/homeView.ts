import * as vscode from 'vscode';
import type { PullRequest } from '@gitglasses/integrations';
import { EngineClient } from '@gitglasses/rpc';
import { shortSha } from '@gitglasses/protocol/sha';
import { RepositoryService } from '../model/repositoryService';
import { ActiveRepo, ViewBase, ViewNode, messageNode, withRepo } from '../views/viewBase';
import type { LaunchpadService } from '../integrations/launchpadService';
import { BUCKET_LABELS } from '../integrations/launchpadLogic';
import { setStatus } from '../commands/ui';
import { relativeTime } from '../system/dates';
import {
  BranchAction,
  BranchStatus,
  HeadInfo,
  branchActionLabel,
  branchCardActions,
  branchCardDescription,
  branchCardTitle,
  glimpsePrs,
  showGetStarted,
} from './homeLogic';
import { conflictLabel } from '../model/conflictLogic';
import { allowedDespiteConflicts } from '../commands/conflictGuard';
import * as sync from '../sync/syncCommands';
import { t } from '../system/l10n';

const REFRESH_DEBOUNCE_MS = 300;

/** The command and icon behind each branch card action. */
const BRANCH_ACTIONS: Record<BranchAction, { command: string; icon: string }> = {
  commit: { command: 'gitglasses.gitCommands', icon: 'check' },
  push: { command: 'gitglasses.home.push', icon: 'arrow-up' },
  publish: { command: 'gitglasses.home.push', icon: 'cloud-upload' },
  pull: { command: 'gitglasses.home.pull', icon: 'arrow-down' },
  switchBranch: { command: 'gitglasses.home.switchBranch', icon: 'arrow-swap' },
  createBranch: { command: 'gitglasses.home.createBranch', icon: 'add' },
};

export const GET_STARTED_DISMISSED_KEY = 'gitglasses.home.getStartedDismissed';

function sectionNode(
  label: string,
  icon: string,
  children: ViewNode[],
  description?: string,
): ViewNode {
  const item = new vscode.TreeItem(label, vscode.TreeItemCollapsibleState.Expanded);
  item.iconPath = new vscode.ThemeIcon(icon);
  item.description = description;
  item.contextValue = 'gitglassesHomeSection';
  return { item, children: () => children };
}

function actionNode(label: string, icon: string, command: string, args?: unknown[]): ViewNode {
  const item = new vscode.TreeItem(label, vscode.TreeItemCollapsibleState.None);
  item.iconPath = new vscode.ThemeIcon(icon);
  item.contextValue = 'gitglassesHomeAction';
  item.command = { command, title: label, arguments: args };
  return { item };
}

function glimpsePrNode(bucket: string, pr: PullRequest): ViewNode {
  const item = new vscode.TreeItem(pr.title, vscode.TreeItemCollapsibleState.None);
  item.iconPath = new vscode.ThemeIcon(
    bucket === 'blocked'
      ? 'error'
      : bucket === 'needs-your-review'
        ? 'code-review'
        : 'git-pull-request',
  );
  const updatedSeconds = Date.parse(pr.updatedAt) / 1000;
  const label = t(BUCKET_LABELS[bucket as keyof typeof BUCKET_LABELS] ?? bucket);
  item.description = `${label} · #${pr.number} · ${pr.repo.owner}/${pr.repo.name} · ${relativeTime(
    Number.isFinite(updatedSeconds) ? updatedSeconds : Date.now() / 1000,
  )}`;
  item.tooltip = `${pr.title}\n${pr.repo.owner}/${pr.repo.name}#${pr.number} ${t(
    'by {0}',
    pr.author.username,
  )}\n${pr.url}`;
  item.contextValue = 'gitglassesHomePr';
  // Reuses the launchpad open handler, which reads `pr` off its argument.
  const node: ViewNode & { pr: PullRequest } = { item, pr };
  item.command = {
    command: 'gitglasses.launchpad.open',
    title: t('Open Pull Request'),
    arguments: [node],
  };
  return node;
}

// An operation left unfinished: the conflicted files, each opening in the
// editor, under a section that says what has to happen next.
function conflictsSection(repo: ActiveRepo, conflicted: readonly string[]): ViewNode {
  const children = conflicted.map((file) => {
    const uri = vscode.Uri.joinPath(vscode.Uri.file(repo.workspacePath ?? repo.rootPath), file);
    const item = new vscode.TreeItem(file, vscode.TreeItemCollapsibleState.None);
    item.resourceUri = uri;
    item.iconPath = new vscode.ThemeIcon('warning');
    item.contextValue = 'gitglassesConflictedFile';
    item.command = { command: 'vscode.open', title: t('Open File'), arguments: [uri] };
    return { item };
  });
  const section = sectionNode(
    t('Conflicts'),
    'warning',
    children,
    t('{0} — resolve, stage, then continue', conflictLabel(conflicted.length)),
  );
  const unfinished =
    'A merge, rebase or cherry-pick is unfinished. Resolve these files and stage ' +
    'them, then continue or abort the operation.';
  section.item.tooltip = t(unfinished);
  return section;
}

// Home: at-a-glance branch card with quick actions, a launchpad glimpse,
// and a dismissible get-started section. Recent commits are the Commits
// view's job, right below.
export class HomeViewProvider extends ViewBase {
  private refreshTimer: NodeJS.Timeout | undefined;
  private extraSections: (() => ViewNode[]) | undefined;

  constructor(
    engine: EngineClient,
    repos: RepositoryService,
    private readonly launchpad: LaunchpadService,
    private readonly globalState: vscode.Memento,
  ) {
    super(engine, repos);
    // Any repo change (HEAD, refs, index, stash, …) can move the branch card
    // or recent activity; debounce so bursts collapse into one refresh.
    this.disposables.push(
      this.engine.onNotification('repo/didChange', () => this.scheduleRefresh()),
    );
    // The get-started rows name the blame settings they flip, so a change from
    // any other surface (editor title, command palette) has to re-render them.
    this.disposables.push(
      vscode.workspace.onDidChangeConfiguration((event) => {
        if (
          event.affectsConfiguration('gitglasses.currentLine.enabled') ||
          event.affectsConfiguration('gitglasses.codeLens.enabled')
        ) {
          this.scheduleRefresh();
        }
      }),
    );
  }

  /** Sections a host adds below the launchpad glimpse, re-read on refresh. */
  setExtraSections(sections: () => ViewNode[]): void {
    this.extraSections = sections;
    this.refresh();
  }

  private scheduleRefresh(): void {
    clearTimeout(this.refreshTimer);
    this.refreshTimer = setTimeout(() => this.refresh(), REFRESH_DEBOUNCE_MS);
  }

  protected async getRootNodes(repo: ActiveRepo): Promise<ViewNode[]> {
    // The sections read independent sources, so they are fetched together:
    // the view renders one round trip after the repo resolves.
    const [status, state, remotes, glimpse] = await Promise.all([
      this.engine.request('status/summary', { repoId: repo.repoId }),
      this.engine.request('repo/state', { repoId: repo.repoId }),
      this.engine.request('remote/list', { repoId: repo.repoId }),
      this.launchpadGlimpse(),
    ]);
    const nodes: ViewNode[] = [this.branchCard(status, state.head, remotes.remotes.length > 0)];
    if (status.conflicted.length > 0) nodes.push(conflictsSection(repo, status.conflicted));
    nodes.push(glimpse);
    nodes.push(...(this.extraSections?.() ?? []));
    if (showGetStarted(this.globalState.get<boolean>(GET_STARTED_DISMISSED_KEY))) {
      nodes.push(this.getStarted());
    }
    return nodes;
  }

  private branchCard(status: BranchStatus, head: HeadInfo, hasRemote: boolean): ViewNode {
    const actions = branchCardActions(status, head, hasRemote).map((action) =>
      actionNode(
        branchActionLabel(action, status),
        BRANCH_ACTIONS[action].icon,
        BRANCH_ACTIONS[action].command,
      ),
    );
    const node = sectionNode(
      branchCardTitle(status, head),
      head.detached ? 'git-commit' : 'git-branch',
      actions,
      branchCardDescription(status, head),
    );
    const branchLine = head.unborn
      ? t('Branch: {0}, no commits yet', head.branch || t('(unnamed)'))
      : head.detached
        ? t('HEAD detached at {0}', head.oid)
        : t('Branch: {0}', status.branch);
    const upstreamLines =
      head.unborn || head.detached
        ? []
        : [
            t('Upstream: {0}', status.upstream ?? t('none')),
            t('Ahead {0} / behind {1}', status.ahead, status.behind),
          ];
    node.item.tooltip = [
      branchLine,
      ...upstreamLines,
      t(
        '{0} conflicted, {1} staged, {2} unstaged, {3} untracked',
        status.conflicted.length,
        status.staged.length,
        status.unstaged.length,
        status.untracked.length,
      ),
    ].join('\n');
    return node;
  }

  private async launchpadGlimpse(): Promise<ViewNode> {
    let children: ViewNode[];
    let description: string | undefined;
    try {
      const model = await this.launchpad.getModel();
      if (!model.connected) {
        children = [
          actionNode(t('Connect an integration…'), 'plug', 'gitglasses.connectIntegration'),
        ];
      } else {
        const picked = glimpsePrs(model.groups);
        description =
          model.attentionCount > 0 ? t('{0} need attention', model.attentionCount) : undefined;
        children =
          picked.length > 0
            ? picked.map(({ bucket, item }) => glimpsePrNode(bucket, item))
            : [messageNode(t('No open pull requests involving you'))];
      }
    } catch {
      children = [messageNode(t('Launchpad unavailable'))];
    }
    return sectionNode(t('Launchpad'), 'rocket', children, description);
  }

  private getStarted(): ViewNode {
    // The two blame rows read the settings they flip, so the label and icon say
    // what the click does and the section re-renders when either setting moves.
    const config = vscode.workspace.getConfiguration('gitglasses');
    const inline = config.get<boolean>('currentLine.enabled', true);
    const codeLens = config.get<boolean>('codeLens.enabled', true);
    return sectionNode(t('Get Started'), 'star', [
      actionNode(t('Show Commit Graph'), 'git-branch', 'gitglasses.showGraph'),
      inline
        ? actionNode(t('Hide Inline Blame'), 'circle-slash', 'gitglasses.inlineBlame.hide')
        : actionNode(t('Show Inline Blame'), 'code', 'gitglasses.inlineBlame.show'),
      codeLens
        ? actionNode(t('Hide Blame CodeLens'), 'circle-slash', 'gitglasses.codeLens.hide')
        : actionNode(t('Show Blame CodeLens'), 'location', 'gitglasses.codeLens.show'),
      actionNode(t('Toggle File Blame'), 'eye', 'gitglasses.toggleFileBlame'),
      actionNode(t('Search Commits…'), 'search', 'gitglasses.searchCommits'),
      actionNode(t('Show Visual File History'), 'graph-scatter', 'gitglasses.showFileHistory'),
      actionNode(t('Select Language Model…'), 'symbol-method', 'gitglasses.ai.selectModel'),
      actionNode(t('Dismiss'), 'close', 'gitglasses.home.dismissGetStarted'),
      actionNode(t('Change Display Language'), 'globe', 'gitglasses.selectDisplayLanguage'),
    ]);
  }

  dispose(): void {
    clearTimeout(this.refreshTimer);
    super.dispose();
  }
}

/** Home quick-action commands (branch card children + get-started dismissal). */
export function registerHomeCommands(
  engine: EngineClient,
  repos: RepositoryService,
  view: HomeViewProvider,
  globalState: vscode.Memento,
): vscode.Disposable[] {
  // The shared repo action, plus the card refresh every home action ends with.
  // Actions git refuses mid-conflict confirm first; push is not one of them.
  // A failure report's next step passes the repository the failed action
  // ran on (`target`); otherwise the action runs on the active repository.
  const onRepo = (
    label: string,
    action: (repo: ActiveRepo) => Promise<void>,
    options: { guardConflicts?: boolean; target?: unknown } = {},
  ): Promise<void> =>
    withRepo(
      repos,
      label,
      async (repo) => {
        if (
          options.guardConflicts &&
          !(await allowedDespiteConflicts(engine, repo.repoId, label))
        ) {
          return;
        }
        await action(repo);
        view.refresh();
      },
      sync.repoArgument(options.target),
    );

  return [
    vscode.commands.registerCommand('gitglasses.home.push', (target?: unknown) =>
      onRepo('push', (repo) => sync.push(engine, repo), { target }),
    ),
    vscode.commands.registerCommand('gitglasses.home.pull', (target?: unknown) =>
      onRepo('pull', (repo) => sync.pull(engine, repo), { guardConflicts: true, target }),
    ),
    vscode.commands.registerCommand('gitglasses.home.switchBranch', () =>
      onRepo(
        'switch branch',
        async (repo) => {
          const { branches } = await engine.request('refs/list', { repoId: repo.repoId });
          const candidates = branches.filter((branch) => !branch.current);
          if (candidates.length === 0) {
            void vscode.window.showInformationMessage(t('GitGlasses: no other branches.'));
            return;
          }
          const picked = await vscode.window.showQuickPick(
            candidates.map((branch) => ({
              label: branch.name,
              description: shortSha(branch.sha),
            })),
            { placeHolder: t('Branch to switch to') },
          );
          if (!picked) return;
          await engine.request('mutate/switch', { repoId: repo.repoId, ref: picked.label });
          setStatus(t("Switched to '{0}'", picked.label));
        },
        { guardConflicts: true },
      ),
    ),
    vscode.commands.registerCommand('gitglasses.home.createBranch', () =>
      onRepo(
        'create branch',
        async (repo) => {
          const name = await vscode.window.showInputBox({
            prompt: t('Branch name'),
            validateInput: (value) => (value.trim() ? undefined : t('Branch name is required')),
          });
          if (!name) return;
          await engine.request('mutate/branchCreate', {
            repoId: repo.repoId,
            name: name.trim(),
            checkout: true,
          });
          setStatus(t("Created branch '{0}'", name.trim()));
        },
        { guardConflicts: true },
      ),
    ),
    vscode.commands.registerCommand('gitglasses.home.dismissGetStarted', async () => {
      await globalState.update(GET_STARTED_DISMISSED_KEY, true);
      view.refresh();
    }),
  ];
}
