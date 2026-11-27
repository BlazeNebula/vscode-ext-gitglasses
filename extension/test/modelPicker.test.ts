// The language model picker asks for a vendor first and a model second, so
// these cover the grouping and the labels the two lists are built from.

import { describe, expect, it, vi } from 'vitest';

vi.mock('vscode', () => import('./support/fakeVscode'));

import { isCurrentModel, modelLabel, vendorGroups, vendorLabel } from '../src/ai/modelPicker';

const model = (id: string, family: string, name: string, vendor: string) => ({
  id,
  family,
  name,
  vendor,
});

describe('vendorGroups', () => {
  it('keeps the editor order and collects each vendor once', () => {
    const copilot1 = model('a', 'a', 'Alpha', 'copilot');
    const ollama = model('b', 'b', 'Beta', 'ollama');
    const copilot2 = model('c', 'c', 'Gamma', 'copilot');

    const groups = vendorGroups([copilot1, ollama, copilot2]);

    expect(groups.map((group) => group.vendor)).toEqual(['copilot', 'ollama']);
    expect(groups[0].models).toEqual([copilot1, copilot2]);
    expect(groups[1].models).toEqual([ollama]);
  });

  it('keeps a single vendor as one group', () => {
    const groups = vendorGroups([model('a', 'a', 'Alpha', 'copilot')]);

    expect(groups).toHaveLength(1);
    expect(groups[0].models).toHaveLength(1);
  });
});

describe('vendorLabel', () => {
  it('names Copilot the way people know it and leaves other ids alone', () => {
    expect(vendorLabel('copilot')).toBe('GitHub Copilot');
    expect(vendorLabel('ollama')).toBe('ollama');
  });
});

describe('modelLabel', () => {
  it('prefers the display name, then the family, then the id', () => {
    expect(modelLabel(model('id', 'family', 'Name', 'copilot'))).toBe('Name');
    expect(modelLabel(model('id', 'family', '', 'copilot'))).toBe('family');
    expect(modelLabel(model('id', '', '', 'copilot'))).toBe('id');
  });
});

describe('isCurrentModel', () => {
  const alpha = model('id', 'family', 'Name', 'copilot');

  it('matches the id, family or name a setting might hold', () => {
    expect(isCurrentModel(alpha, 'id')).toBe(true);
    expect(isCurrentModel(alpha, 'family')).toBe(true);
    expect(isCurrentModel(alpha, 'Name')).toBe(true);
    expect(isCurrentModel(alpha, 'other')).toBe(false);
  });

  it('matches nothing while the setting is empty', () => {
    expect(isCurrentModel(alpha, undefined)).toBe(false);
    expect(isCurrentModel(alpha, '')).toBe(false);
  });
});
