import { afterEach, describe, expect, it, vi } from 'vitest';
import { t, useVscodeL10n } from '../src/system/l10n';

afterEach(() => useVscodeL10n(undefined));

describe('the host translator', () => {
  it('returns the English source, with its arguments, before the editor is attached', () => {
    expect(t('Copied {0}', 'abc1234')).toBe('Copied abc1234');
    expect(t('Nothing to translate')).toBe('Nothing to translate');
  });

  it('leaves a placeholder alone when no argument was passed for it', () => {
    expect(t('Copied {0} of {1}', 'abc')).toBe('Copied abc of {1}');
  });

  it('asks the editor once the editor is attached', () => {
    const translate = vi.fn((message: string, ...args: (string | number)[]) =>
      message === 'Copied {0}' ? `已复制 ${args[0]}` : message,
    );
    useVscodeL10n({ t: translate });
    expect(t('Copied {0}', 'abc1234')).toBe('已复制 abc1234');
    expect(translate).toHaveBeenCalledWith('Copied {0}', 'abc1234');
  });
});
