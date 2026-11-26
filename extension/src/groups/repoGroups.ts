import * as vscode from 'vscode';
import * as path from 'node:path';
import { randomUUID } from 'node:crypto';
import type { EngineClient } from '@gitglasses/rpc';
import type { RepositoryService } from '../model/repositoryService';
import {
  ExportedRepo,
  RepoGroup,
  groupExportFileName,
  parseGroupExport,
  parseRepoGroups,
  repoDirNameFromUrl,
  serializeGroupExport,
  serializeRepoGroups,
  uniqueGroupName,
  workspaceFileContents,
  workspaceFileName,
} from './groupsLogic';
import { t } from '../system/l10n';

const STORAGE_KEY = 'gitglasses.repoGroups';

async function pathExists(fsPath: string): Promise<boolean> {
  try {
    await vscode.workspace.fs.stat(vscode.Uri.file(fsPath));
    return true;
  } catch {
    return false;
  }
}

// Named repo groups persisted in globalState (Settings Sync enabled). A group
// opens as a generated multi-root .code-workspace in a new window, which
// leaves the current window's folder set untouched. Groups can be shared as
// .ggworkspace files carrying remote URLs (portable) with path fallbacks.
export class RepoGroupsManager {
  constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly engine: EngineClient,
    private readonly repos: RepositoryService,
  ) {
    context.globalState.setKeysForSync([STORAGE_KEY]);
  }

  private load(): RepoGroup[] {
    return parseRepoGroups(this.context.globalState.get(STORAGE_KEY));
  }

  private save(groups: readonly RepoGroup[]): Thenable<void> {
    return this.context.globalState.update(STORAGE_KEY, serializeRepoGroups(groups));
  }

  async create(): Promise<void> {
    const folders = (vscode.workspace.workspaceFolders ?? []).filter(
      (folder) => folder.uri.scheme === 'file',
    );
    if (folders.length === 0) {
      void vscode.window.showWarningMessage(
        t('GitGlasses: open a folder before creating a repo group.'),
      );
      return;
    }
    const name = await vscode.window.showInputBox({
      prompt: t('Repo group name'),
      placeHolder: t('e.g. frontend + api'),
      validateInput: (value) => (value.trim() ? undefined : t('Name is required')),
    });
    if (!name) return;

    const groups = this.load();
    groups.push({
      id: randomUUID().slice(0, 8),
      name: name.trim(),
      repos: folders.map((folder) => ({ path: folder.uri.fsPath })),
    });
    await this.save(groups);
    void vscode.window.showInformationMessage(
      folders.length === 1
        ? t('GitGlasses: created repo group "{0}" with {1} folder.', name.trim(), folders.length)
        : t('GitGlasses: created repo group "{0}" with {1} folders.', name.trim(), folders.length),
    );
  }

  async open(): Promise<void> {
    const group = await this.pickGroup(t('Open repo group'));
    if (!group) return;

    await vscode.workspace.fs.createDirectory(this.context.globalStorageUri);
    const fileUri = vscode.Uri.joinPath(this.context.globalStorageUri, workspaceFileName(group));
    await vscode.workspace.fs.writeFile(
      fileUri,
      new TextEncoder().encode(workspaceFileContents(group)),
    );
    await vscode.commands.executeCommand('vscode.openFolder', fileUri, { forceNewWindow: true });
  }

  async delete(): Promise<void> {
    const group = await this.pickGroup(t('Delete repo group'));
    if (!group) return;
    await this.save(this.load().filter((candidate) => candidate.id !== group.id));
    void vscode.window.showInformationMessage(
      t('GitGlasses: deleted repo group "{0}".', group.name),
    );
  }

  /** The repo's origin fetch URL via engine remote/list, when discoverable. */
  private async remoteUrlFor(repoPath: string): Promise<string | undefined> {
    try {
      // locateOrDiscover keys discovery on the parent directory, so a
      // synthetic child path discovers the folder itself.
      const probe = vscode.Uri.file(path.join(repoPath, '.gitglasses'));
      const located = await this.repos.locateOrDiscover(probe);
      if (!located) return undefined;
      const { remotes } = await this.engine.request('remote/list', { repoId: located.repoId });
      const origin = remotes.find((remote) => remote.name === 'origin') ?? remotes[0];
      return origin?.fetchUrl || undefined;
    } catch {
      return undefined;
    }
  }

  /** Export a group as a shareable .ggworkspace file (remote URLs preferred). */
  async export(): Promise<void> {
    const group = await this.pickGroup(t('Export repo group'));
    if (!group) return;

    const exported: ExportedRepo[] = [];
    for (const repo of group.repos) {
      const remoteUrl = await this.remoteUrlFor(repo.path);
      exported.push(remoteUrl ? { remoteUrl } : { path: repo.path });
    }

    const target = await vscode.window.showSaveDialog({
      defaultUri: vscode.Uri.file(
        path.join(
          vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? '',
          groupExportFileName(group.name),
        ),
      ),
      filters: { [t('GitGlasses Repo Group')]: ['ggworkspace'] },
    });
    if (!target) return;
    await vscode.workspace.fs.writeFile(
      target,
      new TextEncoder().encode(serializeGroupExport(group.name, exported)),
    );
    void vscode.window.showInformationMessage(
      t('GitGlasses: exported repo group "{0}" to {1}.', group.name, target.fsPath),
    );
  }

  /** Resolve one imported repo entry to a local path (clone/locate/skip). */
  private async resolveImportedRepo(repo: ExportedRepo): Promise<string | undefined> {
    if (repo.path && (await pathExists(repo.path))) return repo.path;

    const what = repo.remoteUrl ?? repo.path ?? '';
    interface Action extends vscode.QuickPickItem {
      id: 'clone' | 'locate' | 'skip';
    }
    const actions: Action[] = [];
    if (repo.remoteUrl) {
      actions.push({
        id: 'clone',
        label: t('$(repo-clone) Clone…'),
        description: repo.remoteUrl,
      });
    }
    actions.push(
      {
        id: 'locate',
        label: t('$(folder-opened) Locate…'),
        description: t('pick an existing local copy'),
      },
      {
        id: 'skip',
        label: t('$(close) Skip'),
        description: t('leave this repo out of the group'),
      },
    );
    const action = await vscode.window.showQuickPick(actions, {
      placeHolder: t('Repo not found locally: {0}', what),
      ignoreFocusOut: true,
    });
    if (!action || action.id === 'skip') return undefined;

    if (action.id === 'clone' && repo.remoteUrl) {
      const parent = await vscode.window.showInputBox({
        prompt: t('Directory to clone {0} into', repo.remoteUrl),
        value: vscode.workspace.workspaceFolders?.[0]?.uri.fsPath
          ? path.dirname(vscode.workspace.workspaceFolders[0].uri.fsPath)
          : '',
        ignoreFocusOut: true,
        validateInput: (value) => (value.trim() ? undefined : t('Enter a directory')),
      });
      if (!parent) return undefined;
      // The engine has no clone method; delegate to the built-in git
      // extension's clone command, which clones <parent>/<repo-name>.
      try {
        await vscode.commands.executeCommand('git.clone', repo.remoteUrl, parent.trim());
      } catch {
        void vscode.window.showWarningMessage(
          t(
            'GitGlasses: cloning {0} failed or was cancelled; the repo was skipped.',
            repo.remoteUrl,
          ),
        );
        return undefined;
      }
      return path.join(parent.trim(), repoDirNameFromUrl(repo.remoteUrl));
    }

    const picked = await vscode.window.showOpenDialog({
      canSelectFiles: false,
      canSelectFolders: true,
      canSelectMany: false,
      title: t('Locate the local copy of {0}', what),
    });
    return picked?.[0]?.fsPath;
  }

  /** Import a .ggworkspace file, resolving each repo to a local folder. */
  async import(): Promise<void> {
    const picked = await vscode.window.showOpenDialog({
      canSelectMany: false,
      filters: {
        [t('GitGlasses Repo Group')]: ['ggworkspace', 'json'],
        [t('All Files')]: ['*'],
      },
    });
    if (!picked?.[0]) return;
    const text = new TextDecoder().decode(await vscode.workspace.fs.readFile(picked[0]));

    const parsed = parseGroupExport(text);
    if (!parsed.ok) {
      void vscode.window.showErrorMessage(
        t('GitGlasses: cannot import group — {0}.', parsed.error),
      );
      return;
    }

    const resolvedPaths: string[] = [];
    for (const repo of parsed.repos) {
      const resolved = await this.resolveImportedRepo(repo);
      if (resolved) resolvedPaths.push(resolved);
    }
    if (resolvedPaths.length === 0) {
      void vscode.window.showWarningMessage(
        t('GitGlasses: no repos were resolved, so the group was not created.'),
      );
      return;
    }

    const groups = this.load();
    const name = uniqueGroupName(
      parsed.name,
      groups.map((group) => group.name),
    );
    groups.push({
      id: randomUUID().slice(0, 8),
      name,
      repos: resolvedPaths.map((repoPath) => ({ path: repoPath })),
    });
    await this.save(groups);
    const skipped = parsed.repos.length - resolvedPaths.length;
    const repoCount =
      resolvedPaths.length === 1
        ? t('{0} repo', resolvedPaths.length)
        : t('{0} repos', resolvedPaths.length);
    void vscode.window.showInformationMessage(
      skipped > 0
        ? t(
            'GitGlasses: imported repo group "{0}" with {1} ({2} skipped).',
            name,
            repoCount,
            skipped,
          )
        : t('GitGlasses: imported repo group "{0}" with {1}.', name, repoCount),
    );
  }

  private async pickGroup(placeHolder: string): Promise<RepoGroup | undefined> {
    const groups = this.load();
    if (groups.length === 0) {
      void vscode.window.showInformationMessage(t('GitGlasses: no repo groups yet.'));
      return undefined;
    }
    const picked = await vscode.window.showQuickPick(
      groups.map((group) => ({
        label: group.name,
        description:
          group.repos.length === 1
            ? t('{0} folder', group.repos.length)
            : t('{0} folders', group.repos.length),
        detail: group.repos.map((repo) => repo.path).join(', '),
        group,
      })),
      { placeHolder },
    );
    return picked?.group;
  }
}
