// Pure text for the unresolved-conflict surfaces (no vscode imports): the
// status bar label and tooltip, and the confirmation shown before a mutation
// runs on top of a conflicted working tree.

import type { Confirmation } from '../commands/confirmations';
import { t } from '../system/l10n';

const TOOLTIP_FILE_LIMIT = 10;

export function conflictLabel(count: number): string {
  return count === 1 ? t('{0} conflict', count) : t('{0} conflicts', count);
}

/** Status bar tooltip: the count, then the conflicted paths, capped. */
export function conflictTooltip(files: readonly string[]): string {
  const lines = [t('{0} to resolve:', conflictLabel(files.length))];
  lines.push(...files.slice(0, TOOLTIP_FILE_LIMIT));
  if (files.length > TOOLTIP_FILE_LIMIT) {
    lines.push(t('…and {0} more', files.length - TOOLTIP_FILE_LIMIT));
  }
  return lines.join('\n');
}

/** Confirmation for running `operation` while conflicts are unresolved. */
export function confirmWithConflicts(operation: string, files: readonly string[]): Confirmation {
  return {
    message: t(
      'This repository has {0} to resolve. Run {1} anyway?',
      conflictLabel(files.length),
      operation,
    ),
    detail: [
      t('Git refuses most operations while a merge, rebase or cherry-pick is unfinished.'),
      '',
      conflictTooltip(files),
    ].join('\n'),
  };
}
