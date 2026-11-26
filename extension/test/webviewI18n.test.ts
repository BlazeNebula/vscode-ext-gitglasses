import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../webviews-src/shared/i18n';

function pageLanguage(language: string): void {
  vi.stubGlobal('document', { documentElement: { lang: language } });
}

afterEach(() => vi.unstubAllGlobals());

describe('the webview dictionaries', () => {
  it('falls back to the English source when there is no page', () => {
    expect(t('Human-written')).toBe('Human-written');
    expect(t('{0} files changed', 3)).toBe('3 files changed');
  });

  it('falls back to the English source for a language without a dictionary', () => {
    pageLanguage('fr');
    expect(t('Human-written')).toBe('Human-written');
  });

  it('translates through the page language', () => {
    pageLanguage('zh-CN');
    expect(t('Human-written')).toBe('人类编写');
    expect(t('Modified')).toBe('已修改');
  });

  it('substitutes arguments in a translation', () => {
    pageLanguage('zh-cn');
    expect(t('session: {0}', 'https://example.test/s/1')).toBe('会话：https://example.test/s/1');
  });

  it('keeps the English source for a string the dictionary does not have', () => {
    pageLanguage('zh-cn');
    expect(t('Not in the dictionary at all')).toBe('Not in the dictionary at all');
  });
});
