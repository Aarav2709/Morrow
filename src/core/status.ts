// a status property: one option of a list, as with a select, where every option sits in one of three fixed
// stages, so progress, rollups, filters and automations can tell how far along a row is whatever its options
// are called
import { conditionsOf, keepConditions } from './filters';
import { AUTO_COLORS, STATUS_GROUPS } from './model';
import type { ColorName, DatabaseDef, PropDef, PropValue, SelectOption, StatusGroup, ViewDef } from './model';

// a filter or automation value that stands for every option of a stage rather than one of them. option ids
// never hold a colon, so the two can't be mistaken for each other
const GROUP_VALUE = 'group:';

export function groupValueOf(group: StatusGroup): string {
  return GROUP_VALUE + group;
}

export function statusGroupFromValue(value: PropValue | undefined): StatusGroup | null {
  if (typeof value !== 'string' || !value.startsWith(GROUP_VALUE)) return null;
  const group = value.slice(GROUP_VALUE.length);
  return (STATUS_GROUPS as readonly string[]).includes(group) ? (group as StatusGroup) : null;
}

// the stage an option's name sounds like, for options that come without one: from a file written by hand, a
// select turned into a status, or a name typed into a row's file. anything unclear is still to do
const NOT_STARTED = /\bnot\b|\bno\b|\bun(?!der)|sin empezar|por hacer|pendiente|não|nao|a fazer|не /i;
const DONE =
  /\b(done|complete|completed|finished|closed|resolved|shipped|cancell?ed|archived)\b|hech|terminad|completad|conclu|finalizad|feit|cancelad|готов|сделан|выполнен|заверш|закрыт/i;
const DOING =
  /\b(doing|progress|started|active|working|review|reading|ongoing|wip)\b|en curso|en progreso|haciendo|em andamento|em progresso|fazendo|lendo|leyendo|в работе|в процессе|делаю|читаю/i;

export function guessStatusGroup(name: string): StatusGroup {
  if (NOT_STARTED.test(name)) return 'todo';
  if (DONE.test(name)) return 'done';
  if (DOING.test(name)) return 'doing';
  return 'todo';
}

// the stage an option is in, to do when it has none
export function optionGroup(option: Pick<SelectOption, 'group'>): StatusGroup {
  return option.group ?? 'todo';
}

// the stage a row's value of a status is in, null when it has none or the property is not a status
export function statusGroupOf(prop: PropDef | undefined, value: PropValue | undefined): StatusGroup | null {
  if (prop?.type !== 'status' || typeof value !== 'string') return null;
  const option = prop.options.find((candidate) => candidate.id === value);
  return option ? optionGroup(option) : null;
}

// a property's options in the order they show: a status's by stage, each stage in its own order
export function orderedOptions(prop: Pick<PropDef, 'type' | 'options'>): SelectOption[] {
  if (prop.type !== 'status') return prop.options;
  return STATUS_GROUPS.flatMap((group) => prop.options.filter((option) => optionGroup(option) === group));
}

// the first option of a stage, what a row is set to when an automation sets the stage rather than an option
export function firstOptionOf(prop: PropDef, group: StatusGroup): SelectOption | null {
  return prop.options.find((option) => optionGroup(option) === group) ?? null;
}

// the options a new status starts with, one in each stage, named in the interface's language by the app
export function statusOptions(
  newId: () => string,
  names: readonly [string, string, string] = ['Not started', 'In progress', 'Done'],
): SelectOption[] {
  const colors: ColorName[] = ['gray', 'blue', 'green'];
  return STATUS_GROUPS.map((group, index) => ({
    id: newId(),
    name: names[index]!,
    color: colors[index]!,
    group,
  }));
}

// an option made for a status from a name, in the stage its name sounds like unless one is given
export function newStatusOption(
  name: string,
  index: number,
  newId: () => string,
  group: StatusGroup = guessStatusGroup(name),
): SelectOption {
  return { id: newId(), name, color: AUTO_COLORS[index % AUTO_COLORS.length]!, group };
}

// the options a property has once it is turned into another type. options carry over between select,
// multi-select and status, a status's taking the stage their names sound like and the others losing theirs.
// made is how the options are worked out from the rows' values when the old type had none
export function optionsForType(
  prop: PropDef,
  type: PropDef['type'],
  made: () => SelectOption[],
): SelectOption[] {
  if (type !== 'select' && type !== 'multiSelect' && type !== 'status') return [];
  const had = prop.type === 'select' || prop.type === 'multiSelect' || prop.type === 'status';
  const options = had ? prop.options : made();
  return options.map(({ group, ...option }) =>
    type === 'status' ? { ...option, group: group ?? guessStatusGroup(option.name) } : option,
  );
}

// a status's options with one put in a stage, before another option or else at the end of the stage. the
// stage decides where it shows, so the end of the list is the end of the stage
export function placeStatusOption(
  options: SelectOption[],
  id: string,
  before: string | null,
  group: StatusGroup,
): SelectOption[] {
  const moved = options.find((item) => item.id === id);
  if (!moved || before === id) return options;
  const rest = options.filter((item) => item.id !== id);
  const at = before ? rest.findIndex((item) => item.id === before) : -1;
  rest.splice(at < 0 ? rest.length : at, 0, { ...moved, group });
  return rest;
}

// an option dropped on another goes in its stage: before it when dragged up, after it when dragged down, as
// a select's option does, so the end of a stage can be reached by dropping on its last option
export function dropStatusOption(
  options: SelectOption[],
  id: string,
  target: string,
  group: StatusGroup,
): SelectOption[] {
  const shown = STATUS_GROUPS.flatMap((stage) => options.filter((option) => optionGroup(option) === stage));
  const from = shown.findIndex((option) => option.id === id);
  const to = shown.findIndex((option) => option.id === target);
  if (from < 0 || to < 0 || from >= to) return placeStatusOption(options, id, target, group);
  const after = shown[to + 1];
  return placeStatusOption(options, id, after && optionGroup(after) === group ? after.id : null, group);
}

// the arrow keys move a status's option a place up or down, from the end of a stage into the next one
export function stepStatusOption(options: SelectOption[], id: string, by: -1 | 1): SelectOption[] {
  const shown = STATUS_GROUPS.flatMap((stage) => options.filter((option) => optionGroup(option) === stage));
  const index = shown.findIndex((item) => item.id === id);
  const option = shown[index];
  if (!option) return options;
  const group = optionGroup(option);
  const stage = STATUS_GROUPS.indexOf(group);
  const sameStage = (item: SelectOption | undefined) => !!item && optionGroup(item) === group;
  if (by === -1) {
    if (sameStage(shown[index - 1])) return placeStatusOption(options, id, shown[index - 1]!.id, group);
    if (stage > 0) return placeStatusOption(options, id, null, STATUS_GROUPS[stage - 1]!);
    return options;
  }
  if (sameStage(shown[index + 1]))
    return placeStatusOption(options, id, sameStage(shown[index + 2]) ? shown[index + 2]!.id : null, group);
  if (stage < STATUS_GROUPS.length - 1) {
    const next = STATUS_GROUPS[stage + 1]!;
    const first = options.find((item) => optionGroup(item) === next);
    return placeStatusOption(options, id, first?.id ?? null, next);
  }
  return options;
}

// filters, colour rules, automations and column totals that go by a stage mean nothing once the property is no longer a
// status, and a filter left on one would hide every row, so they go with the type
export function withoutStages(database: DatabaseDef, propId: string): DatabaseDef {
  const staged = (prop: string, value: PropValue) =>
    prop === propId && [value].flat().some((item) => statusGroupFromValue(item) !== null);
  return {
    ...database,
    views: database.views.map((view) => {
      const filters = keepConditions(view.filters, (rule) => !staged(rule.prop, rule.value));
      const total = view.totals?.[propId];
      const stale = total === 'complete' || total === 'percentComplete';
      // a colour rule loses its conditions on a stage, and goes when it has none left
      const colorRules = view.colorRules?.flatMap((rule) => {
        const conditions = rule.conditions.filter((condition) => !staged(condition.prop, condition.value));
        if (conditions.length === rule.conditions.length) return [rule];
        return conditions.length ? [{ ...rule, conditions }] : [];
      });
      const recoloured =
        colorRules?.some((rule, index) => rule !== view.colorRules![index]) ||
        colorRules?.length !== view.colorRules?.length;
      const filtered = conditionsOf(filters).length !== conditionsOf(view.filters).length;
      if (!filtered && !stale && !recoloured) return view;
      const next: ViewDef = { ...view, filters };
      if (recoloured) {
        if (colorRules?.length) next.colorRules = colorRules;
        else delete next.colorRules;
      }
      if (stale) {
        const { [propId]: _gone, ...totals } = view.totals!;
        if (Object.keys(totals).length) next.totals = totals;
        else delete next.totals;
      }
      return next;
    }),
    ...(database.automations
      ? {
          // an automation set off by a stage, or setting a row of this database to one, goes
          automations: database.automations.filter(
            ({ trigger, actions }) =>
              !(trigger.kind === 'value' && staged(trigger.prop, trigger.value)) &&
              !actions.some(
                (action) =>
                  action.kind === 'set' &&
                  Object.entries(action.values).some(
                    ([prop, entry]) => !entry.formula && staged(prop, entry.value),
                  ),
              ),
          ),
        }
      : {}),
  };
}
