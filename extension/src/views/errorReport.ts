// Failure reporting for git operations started from the UI: a notification
// with the line that matters, git's whole explanation one click away, and the
// full text in the GitGlasses output channel.

import * as vscode from 'vscode';
import { errorMessage } from '../commands/ui';
import { t } from '../system/l10n';
import { hasMoreDetail, summarizeGitError } from './refActionsLogic';

export type LogFn = (line: string) => void;

/** Shows "<label> failed: <summary>" and logs the full message. */
export function reportGitError(label: string, error: unknown, log: LogFn): void {
  const showDetails = t('Show Details');
  const full = errorMessage(error);
  log(`${label} failed: ${full}`);
  const summary = summarizeGitError(full);
  const actions = hasMoreDetail(full) ? [showDetails] : [];
  void vscode.window
    .showErrorMessage(t('GitGlasses: {0} failed: {1}', label, summary), ...actions)
    .then((choice) => {
      if (choice !== showDetails) return;
      void vscode.window.showErrorMessage(t('{0} failed', label), { modal: true, detail: full });
    });
}
