import { isDataStep, VARIABLE_NAME, webhookUrlOk } from '../../../core/buttons';
import type { ButtonDef, ButtonStep, ButtonStepKind } from '../../../core/buttons';
import type { ColorName, DatabaseDef, PageId } from '../../../core/model';
import { actionDraft, fromActionDraft, toActionDraft } from './automationDraft';
import type { ActionDraft } from './automationDraft';

// a button while its steps are being changed, every field as it is typed, turned into the button once each
// step is whole

export interface StepDraft {
  key: string;
  kind: ButtonStepKind;
  // what a set, add or edit step does, as an automation's action is changed
  action: ActionDraft;
  // the blocks an insert step puts in, the message of a confirm or notify step, the body of a webhook, the
  // formula of a variable
  text: string;
  // where a url step goes or a webhook is sent
  url: string;
  above: boolean;
  // the page an open step opens
  page: string;
  // a variable's name
  name: string;
}

export interface ButtonDraft {
  label: string;
  icon: string;
  color: ColorName | '';
  steps: StepDraft[];
}

export function stepDraft(newId: () => string, kind: ButtonStepKind, database: PageId): StepDraft {
  const key = newId();
  return {
    key,
    kind,
    action: actionDraft(
      () => key,
      kind === 'add' || kind === 'edit' ? kind : 'set',
      kind === 'set' ? '' : database,
    ),
    text: '',
    url: '',
    above: false,
    page: '',
    name: '',
  };
}

function toStepDraft(
  step: ButtonStep,
  database: DatabaseDef,
  databaseOf: (id: PageId) => DatabaseDef | null,
  newId: () => string,
): StepDraft {
  const base = stepDraft(newId, step.kind, '');
  if (isDataStep(step)) return { ...base, action: toActionDraft(step, database, databaseOf, newId) };
  switch (step.kind) {
    case 'insert':
      return { ...base, text: step.markdown, above: step.above === true };
    case 'open':
      return { ...base, page: step.page };
    case 'url':
      return { ...base, url: step.url };
    case 'confirm':
    case 'notify':
      return { ...base, text: step.message };
    case 'webhook':
      return { ...base, url: step.url, text: step.body ?? '' };
    case 'variable':
      return { ...base, name: step.name, text: step.formula };
  }
}

export function toButtonDraft(
  button: ButtonDef | undefined,
  database: DatabaseDef,
  databaseOf: (id: PageId) => DatabaseDef | null,
  newId: () => string,
): ButtonDraft {
  return {
    label: button?.label ?? '',
    icon: button?.icon ?? '',
    color: button?.color ?? '',
    steps: (button?.steps ?? []).map((step) => toStepDraft(step, database, databaseOf, newId)),
  };
}

// the step a draft makes, null while a part of it is still missing
export function fromStepDraft(
  draft: StepDraft,
  database: DatabaseDef,
  databaseOf: (id: PageId) => DatabaseDef | null,
): ButtonStep | null {
  switch (draft.kind) {
    case 'set':
    case 'add':
    case 'edit':
      return fromActionDraft({ ...draft.action, kind: draft.kind }, database, databaseOf);
    case 'insert':
      return draft.text.trim()
        ? { kind: 'insert', markdown: draft.text, ...(draft.above ? { above: true } : {}) }
        : null;
    case 'open':
      return draft.page ? { kind: 'open', page: draft.page } : null;
    case 'url': {
      const url = draft.url.trim();
      return /^(https?:\/\/|mailto:|\{\{)/i.test(url) ? { kind: 'url', url } : null;
    }
    case 'confirm':
      return { kind: 'confirm', message: draft.text };
    case 'notify':
      return draft.text.trim() ? { kind: 'notify', message: draft.text } : null;
    case 'webhook': {
      const url = draft.url.trim();
      return webhookUrlOk(url)
        ? { kind: 'webhook', url, ...(draft.text.trim() ? { body: draft.text } : {}) }
        : null;
    }
    case 'variable': {
      const name = draft.name.trim();
      const formula = draft.text.trim();
      return VARIABLE_NAME.test(name) && formula ? { kind: 'variable', name, formula } : null;
    }
  }
}

// the button a draft makes, null while one of its steps is not whole
export function fromButtonDraft(
  draft: ButtonDraft,
  database: DatabaseDef,
  databaseOf: (id: PageId) => DatabaseDef | null,
): ButtonDef | null {
  const steps: ButtonStep[] = [];
  for (const item of draft.steps) {
    const step = fromStepDraft(item, database, databaseOf);
    if (!step) return null;
    steps.push(step);
  }
  const icon = draft.icon.trim();
  return {
    label: draft.label.trim(),
    ...(icon ? { icon } : {}),
    ...(draft.color ? { color: draft.color } : {}),
    steps,
  };
}
