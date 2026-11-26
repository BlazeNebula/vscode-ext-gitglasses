import { t } from './l10n';

/** Human-friendly "N units ago" formatting for unix timestamps (seconds). */
export function relativeTime(
  unixSeconds: number,
  nowUnixSeconds: number = Date.now() / 1000,
): string {
  const deltaSec = nowUnixSeconds - unixSeconds;
  const units: [number, string, string][] = [
    [60 * 60 * 24 * 365, '{0} year ago', '{0} years ago'],
    [60 * 60 * 24 * 30, '{0} month ago', '{0} months ago'],
    [60 * 60 * 24 * 7, '{0} week ago', '{0} weeks ago'],
    [60 * 60 * 24, '{0} day ago', '{0} days ago'],
    [60 * 60, '{0} hour ago', '{0} hours ago'],
    [60, '{0} minute ago', '{0} minutes ago'],
  ];
  for (const [seconds, one, many] of units) {
    const value = Math.floor(deltaSec / seconds);
    if (value >= 1) return t(value > 1 ? many : one, value);
  }
  return t('just now');
}
