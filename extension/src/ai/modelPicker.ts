// Choosing which of the editor's language models GitGlasses asks. A vendor
// (GitHub Copilot, a local model server, …) offers many models, so the picker
// asks for the vendor first and the model second: one question per level, a
// Back row rather than one flat list of everything.

import * as vscode from 'vscode';
import { t } from '../system/l10n';
import { AI_PROVIDER_LABELS, providerFromSetting } from './aiProvider';
import { modelFor } from './providers';
import {
  availableChatModels,
  COPILOT_CHAT_EXTENSION_ID,
  noModelMessage,
} from './providers/vscodeLm';

export interface ModelLike {
  id: string;
  family: string;
  name: string;
  vendor: string;
}

/** The models grouped by vendor, in the order the editor lists them. */
export function vendorGroups<T extends ModelLike>(
  models: readonly T[],
): { vendor: string; models: T[] }[] {
  const groups: { vendor: string; models: T[] }[] = [];
  for (const model of models) {
    const group = groups.find((candidate) => candidate.vendor === model.vendor);
    if (group) group.models.push(model);
    else groups.push({ vendor: model.vendor, models: [model] });
  }
  return groups;
}

/** A vendor's name as people know it; anything unknown keeps its id. */
export function vendorLabel(vendor: string): string {
  return vendor === 'copilot' ? 'GitHub Copilot' : vendor;
}

/** What to call one model in a list: its display name when it has one. */
export function modelLabel(model: ModelLike): string {
  return model.name || model.family || model.id;
}

/** Whether a gitglasses.ai.vscodeLm.model value names this model. */
export function isCurrentModel(model: ModelLike, current: string | undefined): boolean {
  return !!current && (model.id === current || model.family === current || model.name === current);
}

/** Where a model setting belongs: the workspace that already narrows it,
 *  the user's settings otherwise. */
async function writeModel(value: string): Promise<void> {
  const config = vscode.workspace.getConfiguration('gitglasses.ai');
  const scoped = config.inspect<string>('vscodeLm.model')?.workspaceValue !== undefined;
  await config.update(
    'vscodeLm.model',
    value,
    scoped ? vscode.ConfigurationTarget.Workspace : vscode.ConfigurationTarget.Global,
  );
}

interface VendorPick extends vscode.QuickPickItem {
  vendor?: string;
  automatic?: boolean;
}

interface ModelPick extends vscode.QuickPickItem {
  modelId?: string;
  back?: boolean;
}

function vendorItems(
  groups: readonly { vendor: string; models: readonly ModelLike[] }[],
  current: string | undefined,
): VendorPick[] {
  const currentVendor = groups.find((group) =>
    group.models.some((model) => isCurrentModel(model, current)),
  )?.vendor;
  const items: VendorPick[] = [
    {
      label: `${current ? '' : '$(check) '}${t('First available model')}`,
      description: t('preferring GitHub Copilot'),
      automatic: true,
    },
  ];
  for (const group of groups) {
    const mark = group.vendor === currentVendor ? '$(check) ' : '';
    items.push({
      label: `${mark}${vendorLabel(group.vendor)}`,
      description: t('{0} models', group.models.length),
      vendor: group.vendor,
    });
  }
  return items;
}

function modelItems(models: readonly ModelLike[], current: string | undefined): ModelPick[] {
  return models.map((model) => ({
    label: `${isCurrentModel(model, current) ? '$(check) ' : ''}${modelLabel(model)}`,
    description: model.id === modelLabel(model) ? undefined : model.id,
    modelId: model.id,
  }));
}

/** Asks for a vendor, then one of its models; undefined when dismissed. */
async function chooseModel(
  models: readonly vscode.LanguageModelChat[],
  current: string | undefined,
): Promise<string | undefined> {
  const groups = vendorGroups(models);
  let vendor = groups.length === 1 ? groups[0].vendor : undefined;
  for (;;) {
    if (vendor === undefined) {
      const picked = await vscode.window.showQuickPick(vendorItems(groups, current), {
        title: t('Select a Language Model'),
        placeHolder: t('Choose who provides the model'),
      });
      if (!picked) return undefined;
      if (picked.automatic) return '';
      vendor = picked.vendor as string;
    }
    const group = groups.find((candidate) => candidate.vendor === vendor);
    if (!group) return undefined;
    const items: ModelPick[] = [
      { label: `$(arrow-left) ${t('Back')}`, back: true },
      ...modelItems(group.models, current),
    ];
    const picked = await vscode.window.showQuickPick(items, {
      title: t('Select a Language Model'),
      placeHolder: t('{0} models', vendorLabel(group.vendor)),
      ignoreFocusOut: true,
    });
    if (picked === undefined) return undefined;
    if (picked.back) {
      vendor = undefined;
      continue;
    }
    return picked.modelId;
  }
}

/** The command: pick a model, save it, and make sure it is the one AI
 *  commands use. */
export async function pickEditorModel(models?: readonly vscode.LanguageModelChat[]): Promise<void> {
  const available = models ?? (await availableChatModels());
  const current = modelFor('vscode-lm');
  if (available.length === 0) {
    const copilot = vscode.extensions.getExtension(COPILOT_CHAT_EXTENSION_ID) !== undefined;
    void vscode.window.showWarningMessage(noModelMessage(copilot, current));
    return;
  }
  const picked = await chooseModel(available, current);
  if (picked === undefined) return;
  await writeModel(picked);

  const config = vscode.workspace.getConfiguration('gitglasses.ai');
  const provider = providerFromSetting(config.get<string>('provider'));
  if (provider === undefined) {
    await config.update('provider', 'vscode-lm', vscode.ConfigurationTarget.Global);
    return;
  }
  if (provider === 'vscode-lm') return;
  const useModels = t('Use Editor Models');
  const choice = await vscode.window.showWarningMessage(
    t(
      "GitGlasses AI currently uses {0}; the model you picked applies to the editor's own models.",
      t(AI_PROVIDER_LABELS[provider]),
    ),
    useModels,
  );
  if (choice === useModels) {
    await config.update('provider', 'vscode-lm', vscode.ConfigurationTarget.Global);
  }
}

let asked = false;

/** On the first AI command, asks which of the editor's models to use when
 *  more than one is on offer; a single model needs no question, and a
 *  dismissed question stays dismissed for the session. */
export async function promptForEditorModelOnce(): Promise<void> {
  if (asked) return;
  asked = true;
  if (modelFor('vscode-lm')) return;
  const models = await availableChatModels();
  if (models.length < 2) return;
  await pickEditorModel(models);
}
