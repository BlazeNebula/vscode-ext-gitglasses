// What the manifest promises the user before any code runs: palette entries
// only where a command can act, one category for every command, a focused
// default sidebar, view states the extension renders itself, and the
// Commit Graph one click from Source Control.

import { readFileSync } from 'node:fs';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';

interface Command {
  command: string;
  title: string;
  category?: string;
}

interface MenuItem {
  command?: string;
  submenu?: string;
  when?: string;
  group?: string;
}

interface Manifest {
  contributes: {
    commands: Command[];
    submenus?: Array<{ id: string; label: string }>;
    menus: Record<string, MenuItem[]>;
    views: Record<string, Array<{ id: string; name: string; visibility?: string }>>;
    viewsWelcome?: unknown[];
    walkthroughs: Array<{ steps: Array<{ description: string; completionEvents?: string[] }> }>;
  };
}

/** package.nls.json holds the English half of the manifest's %key% strings. */
const nls = JSON.parse(
  readFileSync(path.join(__dirname, '..', 'package.nls.json'), 'utf8'),
) as Record<string, string>;

/** Resolves %key% the way the editor does before showing the manifest. */
function localize<T>(value: T): T {
  if (typeof value === 'string') {
    return value.replace(/%([^%]+)%/g, (whole, key: string) => nls[key] ?? whole) as T;
  }
  if (Array.isArray(value)) return value.map((item) => localize(item)) as T;
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([key, item]) => [key, localize(item)]),
    ) as T;
  }
  return value;
}

const manifest = localize(
  JSON.parse(readFileSync(path.join(__dirname, '..', 'package.json'), 'utf8')) as Manifest,
);
const { commands, menus, views, walkthroughs } = manifest.contributes;

/** Commands that act anywhere: no repository, file or trust needed. */
const ALWAYS_AVAILABLE = new Set([
  'gitglasses.restartEngine',
  'gitglasses.groups.open',
  'gitglasses.groups.delete',
  'gitglasses.groups.export',
  'gitglasses.groups.import',
  'gitglasses.connectIntegration',
  'gitglasses.disconnectIntegration',
  'gitglasses.removeIntegration',
  'gitglasses.launchpad.refresh',
  'gitglasses.ai.chooseProvider',
  'gitglasses.ai.setApiKey',
  'gitglasses.ai.clearApiKey',
  'gitglasses.ai.selectModel',
  'gitglasses.switchMode',
  'gitglasses.selectDisplayLanguage',
  'gitglasses.openWalkthrough',
  'gitglasses.comingFromGitGraph',
]);

describe('command palette', () => {
  const palette = new Map((menus.commandPalette ?? []).map((item) => [item.command, item.when]));

  it('puts every command under the GitGlasses category, without repeating it in the title', () => {
    for (const command of commands) {
      expect(command.category, command.command).toBe('GitGlasses');
      expect(command.title, command.command).not.toMatch(/^GitGlasses:/);
    }
  });

  it('says where each command can act, unless it can act anywhere', () => {
    for (const command of commands) {
      if (ALWAYS_AVAILABLE.has(command.command)) {
        expect(palette.has(command.command), command.command).toBe(false);
      } else {
        expect(palette.get(command.command), command.command).toBeTruthy();
      }
    }
  });

  it('offers repository commands only with a repository open', () => {
    for (const [command, when] of palette) {
      if (when === 'false') continue;
      if (command === 'gitglasses.groups.create' || command === 'gitglasses.selectRepository') {
        continue;
      }
      expect(when, command).toMatch(/\bgitglasses\.hasRepository\b/);
    }
  });

  it('hides commands that need a tree item or a file editor where they have none', () => {
    for (const nodeOnly of [
      'gitglasses.copySha',
      'gitglasses.openCommitDiff',
      'gitglasses.openCommitOnRemote',
      'gitglasses.worktrees.open',
      'gitglasses.launchpad.open',
    ]) {
      expect(palette.get(nodeOnly), nodeOnly).toBe('false');
    }
    for (const fileOnly of [
      'gitglasses.toggleFileBlame',
      'gitglasses.diffWithHead',
      'gitglasses.openOnRemote',
      'gitglasses.stageSelectedHunks',
    ]) {
      expect(palette.get(fileOnly), fileOnly).toMatch(/\bresourceScheme == file\b/);
    }
  });
});

describe('sidebar', () => {
  const sidebar = views.gitglasses;

  it('opens on a focused set of views and keeps the rest a click away', () => {
    const expanded = sidebar.filter((view) => !view.visibility || view.visibility === 'visible');
    const collapsed = sidebar.filter((view) => view.visibility === 'collapsed');
    const hidden = sidebar.filter((view) => view.visibility === 'hidden');
    expect(expanded.map((view) => view.name)).toEqual(['Home', 'Commits', 'File History']);
    expect(collapsed.map((view) => view.name)).toEqual([
      'Branches',
      'Worktrees',
      'Search & Compare',
      'Launchpad',
    ]);
    expect(hidden.map((view) => view.name).sort()).toEqual(
      ['Contributors', 'Remotes', 'Stashes', 'Tags'].sort(),
    );
  });

  it('contributes no welcome content, which some hosts show in place of the tree', () => {
    expect(manifest.contributes.viewsWelcome).toBeUndefined();
  });
});

describe('editor context menu', () => {
  const submenuId = 'gitglasses.editorContext';

  it('folds the file commands into one GitGlasses submenu', () => {
    const menu = menus['editor/context'] ?? [];
    expect(menu.map((entry) => entry.submenu)).toEqual([submenuId]);
    expect(menu[0].when).toMatch(/\bresourceScheme == file\b/);
    expect(manifest.contributes.submenus).toContainEqual(
      expect.objectContaining({ id: submenuId, label: 'GitGlasses' }),
    );
  });

  it('leaves the file condition to the submenu and orders the entries it holds', () => {
    const submenu = menus[submenuId] ?? [];
    expect(submenu.map((entry) => entry.command)).toEqual([
      'gitglasses.showLineStory',
      'gitglasses.suggestChange',
      'gitglasses.openOnRemote',
      'gitglasses.copyRemoteUrl',
      'gitglasses.stageSelectedHunks',
      'gitglasses.unstageSelectedHunks',
    ]);
    for (const entry of submenu) expect(entry.when ?? '').not.toMatch(/resourceScheme/);
  });
});

describe('editor title', () => {
  const title = menus['editor/title'] ?? [];
  const byCommand = new Map(title.map((entry) => [entry.command, entry]));

  it('offers the blame toggles beside the file history button', () => {
    for (const [shown, hidden, key] of [
      [
        'gitglasses.inlineBlame.show',
        'gitglasses.inlineBlame.hide',
        'gitglasses.inlineBlameEnabled',
      ],
      ['gitglasses.codeLens.show', 'gitglasses.codeLens.hide', 'gitglasses.codeLensEnabled'],
    ]) {
      const file = 'resourceScheme == file && gitglasses.hasRepository';
      expect(byCommand.get(shown)?.when, shown).toBe(`${file} && !${key}`);
      expect(byCommand.get(hidden)?.when, hidden).toBe(`${file} && ${key}`);
    }
  });

  it('orders the buttons inline blame, blame CodeLens, file history', () => {
    const groups = new Map(title.map((entry) => [entry.command, entry.group]));
    expect(groups.get('gitglasses.inlineBlame.show')).toBe('navigation@1');
    expect(groups.get('gitglasses.codeLens.show')).toBe('navigation@2');
    expect(groups.get('gitglasses.showFileHistory')).toBe('navigation@3');
  });

  it('keeps the display language button out of the editor title', () => {
    expect(byCommand.has('gitglasses.selectDisplayLanguage')).toBe(false);
    expect(byCommand.has('gitglasses.showFileHistory')).toBe(true);
  });
});

describe('view title', () => {
  const title = menus['view/title'] ?? [];

  it('leaves the blame toggles and the display language to Home and the editor title', () => {
    for (const command of [
      'gitglasses.inlineBlame.show',
      'gitglasses.inlineBlame.hide',
      'gitglasses.codeLens.show',
      'gitglasses.codeLens.hide',
      'gitglasses.selectDisplayLanguage',
    ]) {
      expect(
        title.some((entry) => entry.command === command),
        command,
      ).toBe(false);
    }
  });

  it('keeps the view and file history buttons', () => {
    const commands = title.map((entry) => entry.command);
    expect(commands).toContain('gitglasses.showGraph');
    expect(commands).toContain('gitglasses.showFileHistory');
  });
});

describe('Source Control', () => {
  it('adds a Commit Graph button to the title bar of git repositories', () => {
    const item = (menus['scm/title'] ?? []).find(
      (entry) => entry.command === 'gitglasses.scm.showGraph',
    );
    expect(item?.group).toBe('navigation');
    expect(item?.when).toMatch(/\bscmProvider == git\b/);
    expect(commands.find((command) => command.command === item?.command)).toBeDefined();
  });
});

describe('walkthrough', () => {
  it('links only commands the extension contributes', () => {
    const contributed = new Set(commands.map((command) => command.command));
    for (const step of walkthroughs[0].steps) {
      for (const match of step.description.matchAll(/\(command:([\w.]+)\)/g)) {
        expect(contributed.has(match[1]), match[1]).toBe(true);
      }
      for (const event of step.completionEvents ?? []) {
        expect(contributed.has(event.replace(/^onCommand:/, '')), event).toBe(true);
      }
    }
  });
});
