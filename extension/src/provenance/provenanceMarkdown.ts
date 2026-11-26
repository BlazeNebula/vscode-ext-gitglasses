// The declared-provenance line of the blame hover, as markdown. Pure, so it
// is unit-testable. Every part of it comes from the repository (trailers,
// identities, notes) and is escaped; the session link is rendered for the
// user to open and never fetched.

import { escapeMarkdown, markdownLinkDestination } from '../system/markdown';
import { t } from '../system/l10n';
import type { ProvenanceSummary } from './provenanceLogic';

export function provenanceHoverLine(summary: ProvenanceSummary): string {
  const icon = summary.agent ? '$(sparkle)' : '$(person)';
  let line = t(
    '{0} **{1}** (declared via {2})',
    icon,
    escapeMarkdown(summary.label),
    escapeMarkdown(summary.via),
  );
  if (summary.sessionUrl) {
    line +=
      ` · [${t('session link')}](${markdownLinkDestination(summary.sessionUrl)} ` +
      `"${t('The agent session, as the commit declares it')}")`;
  }
  return line;
}
