import { createHash } from 'node:crypto';
import { buildChoreWeek, isChoreDue } from '../../shared/chores';
import { REMINDER_MINUTES } from '../../shared/reminders';
import { dateKind, nextOccurrence } from '../../shared/dates';
import { groceryKey } from '../../shared/grocery';
import { countPlanned, DEFAULT_MEAL_LAYOUT, mealSlots } from '../../shared/meals';
import {
  ALL_UNITS,
  DATE_KINDS,
  FUN_CATEGORIES,
  MAX_COMPONENTS,
  MAX_CORE_MEALS,
  MEAL_NAME_MAX,
  RECIPE_KINDS,
  type Chore,
  type ChoreAssignment,
  type ChoreInput,
  type Completion,
  type DateKind,
  type ExtraItem,
  type ExtraItemInput,
  type FunCategory,
  type FunIdea,
  type FunIdeaInput,
  type GroceryMark,
  type GroceryWeek,
  type ImportantDate,
  type HouseholdSettings,
  type ImportantDateInput,
  type MealCook,
  type MealCooks,
  type MealLayout,
  type MealPlan,
  type MealScale,
  type MealSlots,
  type Recipe,
  type RecipeInput,
  type RecipeKind,
  type Summary,
  type TodoInput,
  type Unit,
  UNITS,
} from '../../shared/types';
import { addWeeks, currentWeek, DEFAULT_WEEK_START, isISODate, isWeekStart, isWeekStartDay } from '../../shared/weeks';
import {
  asObject,
  badRequest,
  clean,
  int,
  isoTimestamp,
  notFound,
  num,
  Router,
  str,
  type Deps,
  type PushSubscriptionJSON,
} from './http';
import { clearReminders, sendToMember, syncReminders, type StoredTodo } from './reminders';
import { MAX_SUFFIX } from './store';

export const router = new Router();

// ---------- helpers ----------

function weekParam(value: string | undefined, field = 'week'): string {
  if (!isWeekStart(value)) throw badRequest(`${field} must be a Monday in YYYY-MM-DD format`);
  return value;
}

const byName = (a: { name: string }, b: { name: string }) =>
  a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });

async function memberIds(deps: Deps): Promise<Set<string>> {
  return new Set((await deps.members()).map((m) => m.id));
}

// ---------- household settings ----------
// One shared record per household, under SETTINGS. Both phones see the same.

const SETTINGS_SK = 'household';
const LAYOUT_SK = 'meal-layout';

async function loadSettings(deps: Deps): Promise<HouseholdSettings> {
  const saved = await deps.store.get<HouseholdSettings>('SETTINGS', SETTINGS_SK);
  return { weekStartDay: saved && isWeekStartDay(saved.weekStartDay) ? saved.weekStartDay : DEFAULT_WEEK_START };
}

router.on('GET', '/settings', async ({ deps }) => loadSettings(deps));

router.on('PUT', '/settings', async ({ body, deps }) => {
  const o = asObject(body);
  if (!isWeekStartDay(o.weekStartDay)) throw badRequest('weekStartDay must be 0 (Sunday) to 6 (Saturday)');
  const settings: HouseholdSettings = { ...(await loadSettings(deps)), weekStartDay: o.weekStartDay };
  await deps.store.put('SETTINGS', SETTINGS_SK, settings);
  return settings;
});

// ---------- members & summary ----------

router.on('GET', '/members', async ({ deps }) => (await deps.members()).sort(byName));

router.on('GET', '/me', async ({ user }) => user);

router.on('GET', '/summary', async ({ query, deps }): Promise<Summary> => {
  const week = query.week ? weekParam(query.week) : currentWeek(deps.now(), (await loadSettings(deps)).weekStartDay);
  // The client says what day it is for them, so countdowns match their calendar.
  const today = isISODate(query.today) ? query.today : null;
  const [chores, completions, todos, plan, layout, fun, dates] = await Promise.all([
    deps.store.query<Chore>('CHORE'),
    deps.store.query<Completion>('COMPLETION', { beginsWith: `${week}#` }),
    deps.store.query<StoredTodo>('TODO'),
    deps.store.get<MealPlan>('MEALPLAN', week),
    loadLayout(deps),
    deps.store.query<FunIdea>('FUN'),
    today ? deps.store.query<ImportantDate>('DATE') : Promise.resolve([]),
  ]);
  const soonest = today
    ? dates
        .map((d) => ({ d, next: nextOccurrence(d, today) }))
        .filter((x) => x.next.daysUntil >= 0)
        .sort((a, b) => a.next.daysUntil - b.next.daysUntil)[0]
    : undefined;
  const due = chores.filter((c) => isChoreDue(c, week));
  const done = new Set(completions.map((c) => c.choreId));
  const now = deps.now().toISOString();
  return {
    choresDue: due.length,
    choresLeft: due.filter((c) => !done.has(c.id)).length,
    mealsPlanned: plan ? countPlanned(layout, plan.slots) : 0,
    mealsTotal: layout.meals.length,
    todosOpen: todos.length,
    todosOverdue: todos.filter((t) => t.dueAt && t.dueAt < now).length,
    funIdeas: fun.filter((f) => !f.doneOn).length,
    nextDate: soonest
      ? { title: soonest.d.title, icon: dateKind(soonest.d.kind).icon, daysUntil: soonest.next.daysUntil }
      : null,
  };
});

// ---------- chores ----------

function parseChore(body: unknown): ChoreInput {
  const o = asObject(body);
  if (!isWeekStart(o.startWeek)) throw badRequest('Start week must be a Monday');
  return {
    name: str(o.name, 'Name', { min: 1, max: 80 }),
    cadenceWeeks: int(o.cadenceWeeks ?? 1, 'Cadence', 1, 52),
    startWeek: o.startWeek,
  };
}

router.on('GET', '/chores', async ({ deps }) => (await deps.store.query<Chore>('CHORE')).map(clean).sort(byName));

router.on('POST', '/chores', async ({ body, deps }) => {
  const chore: Chore = { ...parseChore(body), id: deps.newId(), createdAt: deps.now().toISOString() };
  await deps.store.put('CHORE', chore.id, chore);
  return chore;
});

router.on('PUT', '/chores/:id', async ({ params, body, deps }) => {
  const existing = await deps.store.get<Chore>('CHORE', params.id);
  if (!existing) throw notFound('Chore');
  const chore: Chore = { ...clean(existing), ...parseChore(body) };
  await deps.store.put('CHORE', chore.id, chore);
  return chore;
});

router.on('DELETE', '/chores/:id', async ({ params, deps }) => {
  await deps.store.delete('CHORE', params.id);
});

router.on('GET', '/chores/week/:week', async ({ params, deps }) => {
  const week = weekParam(params.week);
  const [chores, completions, assignments] = await Promise.all([
    deps.store.query<Chore>('CHORE'),
    // A year of history is plenty to find "who did it last time".
    deps.store.query<Completion>('COMPLETION', { gte: addWeeks(week, -52), lte: `${week}#${MAX_SUFFIX}` }),
    deps.store.query<ChoreAssignment>('CHOREASSIGN', { beginsWith: `${week}#` }),
  ]);
  return buildChoreWeek(chores.map(clean), week, completions.map(clean), assignments.map(clean));
});

// Assignments say who's going to do a chore this week, before anyone does it.
// Either person can set or change them. Stored under CHOREASSIGN, sk `${week}#${choreId}`.

router.on('PUT', '/chores/:id/assignments/:week', async ({ params, body, user, deps }) => {
  const week = weekParam(params.week);
  const chore = await deps.store.get<Chore>('CHORE', params.id);
  if (!chore) throw notFound('Chore');
  const { assignedTo } = asObject(body);
  if (typeof assignedTo !== 'string' || !(await memberIds(deps)).has(assignedTo)) {
    throw badRequest('assignedTo must be a household member');
  }
  const assignment: ChoreAssignment = {
    choreId: chore.id,
    week,
    assignedTo,
    assignedBy: user.id,
    assignedAt: deps.now().toISOString(),
  };
  await deps.store.put('CHOREASSIGN', `${week}#${chore.id}`, assignment);
  return assignment;
});

router.on('DELETE', '/chores/:id/assignments/:week', async ({ params, deps }) => {
  await deps.store.delete('CHOREASSIGN', `${weekParam(params.week)}#${params.id}`);
});

router.on('PUT', '/chores/:id/completions/:week', async ({ params, body, deps }) => {
  const week = weekParam(params.week);
  const chore = await deps.store.get<Chore>('CHORE', params.id);
  if (!chore) throw notFound('Chore');
  const { completedBy } = asObject(body);
  if (typeof completedBy !== 'string' || !(await memberIds(deps)).has(completedBy)) {
    throw badRequest('completedBy must be a household member');
  }
  const completion: Completion = {
    choreId: chore.id,
    choreName: chore.name,
    week,
    completedBy,
    completedAt: deps.now().toISOString(),
  };
  await deps.store.put('COMPLETION', `${week}#${chore.id}`, completion);
  return completion;
});

router.on('DELETE', '/chores/:id/completions/:week', async ({ params, deps }) => {
  await deps.store.delete('COMPLETION', `${weekParam(params.week)}#${params.id}`);
});

router.on('GET', '/completions', async ({ query, deps }) => {
  const to = query.to ? weekParam(query.to, 'to') : currentWeek(deps.now(), (await loadSettings(deps)).weekStartDay);
  const from = query.from ? weekParam(query.from, 'from') : addWeeks(to, -11);
  const items = await deps.store.query<Completion>('COMPLETION', {
    gte: from,
    lte: `${to}#${MAX_SUFFIX}`,
    reverse: true,
  });
  return items.map(clean);
});

// ---------- recipes ----------

function parseRecipe(body: unknown): RecipeInput {
  const o = asObject(body);
  if (!Array.isArray(o.ingredients)) throw badRequest('Ingredients must be a list');
  if (o.ingredients.length > 100) throw badRequest('A recipe can have at most 100 ingredients');
  const ingredients = o.ingredients.map((raw, i) => {
    const ing = asObject(raw);
    const label = `Ingredient ${i + 1}`;
    if (!ALL_UNITS.includes(ing.unit as Unit)) throw badRequest(`${label}: unknown unit`);
    return {
      name: str(ing.name, `${label} name`, { min: 1, max: 80 }),
      quantity: num(ing.quantity, `${label} amount`, 0, 100_000),
      unit: ing.unit as Unit,
    };
  });
  if (o.kind != null && o.kind !== '' && !RECIPE_KIND_IDS.includes(o.kind as string)) {
    throw badRequest('Recipe type must be core, component or none');
  }
  return {
    name: str(o.name, 'Name', { min: 1, max: 100 }),
    ingredients,
    notes: o.notes == null ? '' : str(o.notes, 'Notes', { max: 10_000 }),
    kind: o.kind ? (o.kind as RecipeKind) : null,
  };
}

const RECIPE_KIND_IDS: readonly string[] = RECIPE_KINDS.map((k) => k.id);

/** Recipes saved before tags existed have no `kind`. */
const recipeOut = (r: Recipe) => ({ ...clean(r), kind: r.kind ?? null });

router.on('GET', '/recipes', async ({ deps }) => (await deps.store.query<Recipe>('RECIPE')).map(recipeOut).sort(byName));

router.on('POST', '/recipes', async ({ body, deps }) => {
  const now = deps.now().toISOString();
  const recipe: Recipe = { ...parseRecipe(body), id: deps.newId(), createdAt: now, updatedAt: now };
  await deps.store.put('RECIPE', recipe.id, recipe);
  return recipe;
});

router.on('PUT', '/recipes/:id', async ({ params, body, deps }) => {
  const existing = await deps.store.get<Recipe>('RECIPE', params.id);
  if (!existing) throw notFound('Recipe');
  const recipe: Recipe = { ...clean(existing), ...parseRecipe(body), updatedAt: deps.now().toISOString() };
  await deps.store.put('RECIPE', recipe.id, recipe);
  return recipe;
});

router.on('DELETE', '/recipes/:id', async ({ params, deps }) => {
  await deps.store.delete('RECIPE', params.id);
});

// ---------- meal layout ----------
// The household's core meals (Breakfast, Dinner…) and their optional
// components (Protein, Carb…). Every slot has an id; weekly plans store a
// recipe per slot id. The default layout's ids match plans saved before
// layouts existed, so those keep working.

const SLOT_ID = /^[A-Za-z0-9_-]{1,64}$/;

async function loadLayout(deps: Deps): Promise<MealLayout> {
  const saved = await deps.store.get<MealLayout>('SETTINGS', LAYOUT_SK);
  return saved ? { meals: saved.meals } : structuredClone(DEFAULT_MEAL_LAYOUT);
}

/** New core meals and components arrive without an id and get one here. */
function parseLayout(body: unknown, deps: Deps): MealLayout {
  const o = asObject(body);
  if (!Array.isArray(o.meals)) throw badRequest('meals must be a list');
  if (o.meals.length === 0) throw badRequest('Keep at least one core meal');
  if (o.meals.length > MAX_CORE_MEALS) throw badRequest(`You can have at most ${MAX_CORE_MEALS} core meals`);

  const seen = new Set<string>();
  const takeId = (value: unknown, label: string): string => {
    const id = value == null || value === '' ? deps.newId() : value;
    if (typeof id !== 'string' || !SLOT_ID.test(id)) throw badRequest(`${label} has an invalid id`);
    if (seen.has(id)) throw badRequest(`${label} has the same id as another meal`);
    seen.add(id);
    return id;
  };

  return {
    meals: o.meals.map((raw, i) => {
      const meal = asObject(raw);
      const label = `Core meal ${i + 1}`;
      const components = meal.components ?? [];
      if (!Array.isArray(components)) throw badRequest(`${label}: components must be a list`);
      if (components.length > MAX_COMPONENTS) {
        throw badRequest(`${label} can have at most ${MAX_COMPONENTS} components`);
      }
      return {
        id: takeId(meal.id, label),
        name: str(meal.name, `${label} name`, { min: 1, max: MEAL_NAME_MAX }),
        components: components.map((rawComponent, j) => {
          const component = asObject(rawComponent);
          const componentLabel = `${label}, component ${j + 1}`;
          return {
            id: takeId(component.id, componentLabel),
            name: str(component.name, `${componentLabel} name`, { min: 1, max: MEAL_NAME_MAX }),
          };
        }),
      };
    }),
  };
}

router.on('GET', '/meal-layout', async ({ deps }) => loadLayout(deps));

router.on('PUT', '/meal-layout', async ({ body, deps }) => {
  const layout = parseLayout(body, deps);
  await deps.store.put('SETTINGS', LAYOUT_SK, layout);
  return layout;
});

// ---------- meal plans ----------

/** What's saved under MEALPLAN. Cooks live in their own items (see below). */
type SavedPlan = Omit<MealPlan, 'cooks'>;

/**
 * Loads a week's plan with a value for every slot in the layout. Slots with
 * nothing saved are unplanned at 1×; slots no longer in the layout are left out.
 */
async function loadPlan(deps: Deps, week: string, layout: MealLayout): Promise<MealPlan> {
  const [saved, cookItems] = await Promise.all([
    deps.store.get<SavedPlan>('MEALPLAN', week),
    deps.store.query<MealCook>('MEALCOOK', { beginsWith: `${week}#` }),
  ]);
  const savedCooks = new Map(cookItems.map((c) => [c.slotId, c.cook]));
  const slots: MealSlots = {};
  const scale: MealScale = {};
  const cooks: MealCooks = {};
  for (const { id } of mealSlots(layout)) {
    slots[id] = saved?.slots?.[id] ?? null;
    scale[id] = saved?.scale?.[id] ?? 1;
    const cook = savedCooks.get(id);
    if (cook) cooks[id] = cook;
  }
  return { week, slots, scale, cooks, updatedAt: saved?.updatedAt ?? null, updatedBy: saved?.updatedBy ?? null };
}

router.on('GET', '/meals/:week', async ({ params, deps }) =>
  loadPlan(deps, weekParam(params.week), await loadLayout(deps)),
);

router.on('PUT', '/meals/:week', async ({ params, body, user, deps }) => {
  const week = weekParam(params.week);
  const o = asObject(body);
  const raw = asObject(o.slots);
  const [layout, recipes] = await Promise.all([loadLayout(deps), deps.store.query<Recipe>('RECIPE')]);
  const previous = await loadPlan(deps, week, layout);
  const recipeIds = new Set(recipes.map((r) => r.id));
  const slotList = mealSlots(layout);

  // Slots not in the layout are ignored (the other phone may have an older layout).
  const slots: MealSlots = {};
  for (const slot of slotList) {
    const value = raw[slot.id];
    slots[slot.id] = null;
    if (value == null || value === '') continue;
    if (typeof value !== 'string' || !recipeIds.has(value)) throw badRequest(`Unknown recipe for ${slot.label}`);
    slots[slot.id] = value;
  }

  // Portions: use the ones sent, otherwise keep the old ones, except a slot
  // whose recipe changed starts over at 1×.
  const scale: MealScale = {};
  const rawScale = o.scale === undefined ? null : asObject(o.scale);
  for (const slot of slotList) {
    scale[slot.id] = 1;
    if (!slots[slot.id]) continue; // unplanned slots stay 1×
    if (rawScale) scale[slot.id] = num(rawScale[slot.id] ?? 1, `${slot.label} portion`, 0.25, 10);
    else if (slots[slot.id] === previous.slots[slot.id]) scale[slot.id] = previous.scale[slot.id];
  }

  const plan: SavedPlan = { week, slots, scale, updatedAt: deps.now().toISOString(), updatedBy: user.id };
  await deps.store.put('MEALPLAN', week, plan);
  return { ...plan, cooks: previous.cooks } satisfies MealPlan;
});

// Cooks say who's making a core meal or component that week, with or without
// a recipe picked. Either person can set or change them. Each is its own
// MEALCOOK item, sk `${week}#${slotId}`, so it never races with recipe edits.

router.on('PUT', '/meals/:week/cooks/:slot', async ({ params, body, user, deps }) => {
  const week = weekParam(params.week);
  const slotId = params.slot;
  if (!mealSlots(await loadLayout(deps)).some((s) => s.id === slotId)) throw notFound('Meal');
  const { cook } = asObject(body);
  if (typeof cook !== 'string' || !(await memberIds(deps)).has(cook)) {
    throw badRequest('cook must be a household member');
  }
  const item: MealCook = { week, slotId, cook, assignedBy: user.id, assignedAt: deps.now().toISOString() };
  await deps.store.put('MEALCOOK', `${week}#${slotId}`, item);
  return item;
});

router.on('DELETE', '/meals/:week/cooks/:slot', async ({ params, deps }) => {
  await deps.store.delete('MEALCOOK', `${weekParam(params.week)}#${params.slot}`);
});

// ---------- grocery: à la carte items and shopping marks ----------
// Both are per week. Extras live under EXTRA with sk `${week}#${id}`. Each
// checked/removed line is its own GROCERYMARK item with sk `${week}#${key}`, so
// two people ticking things off at the store never overwrite each other.

const RECENT_WEEKS = 8;
const MAX_RECENT = 12;

type StoredMark = { key: string; mark: GroceryMark };

function parseExtra(body: unknown): ExtraItemInput {
  const o = asObject(body);
  if (!(UNITS as readonly string[]).includes(o.unit as string)) throw badRequest('Unknown unit');
  return {
    name: str(o.name, 'Name', { min: 1, max: 80 }).replace(/\s+/g, ' '),
    quantity: num(o.quantity ?? 1, 'Amount', 0.01, 10_000),
    unit: o.unit as Unit,
  };
}

const extraSk = (week: string, id: string) => `${week}#${id}`;
const markSk = (week: string, key: string) => `${week}#${key}`;

router.on('GET', '/grocery/:week', async ({ params, deps }): Promise<GroceryWeek> => {
  const week = weekParam(params.week);
  const [extras, marks, earlier] = await Promise.all([
    deps.store.query<ExtraItem>('EXTRA', { beginsWith: `${week}#` }),
    deps.store.query<StoredMark>('GROCERYMARK', { beginsWith: `${week}#` }),
    // The bare `${week}` sorts before every `${week}#...`, so this stops at last week.
    deps.store.query<ExtraItem>('EXTRA', { gte: addWeeks(week, -RECENT_WEEKS), lte: week, reverse: true }),
  ]);
  const seen = new Set(extras.map((e) => e.name.toLowerCase()));
  const recent: ExtraItemInput[] = [];
  for (const e of earlier) {
    const name = e.name.toLowerCase();
    if (seen.has(name) || recent.length >= MAX_RECENT) continue;
    seen.add(name);
    recent.push({ name: e.name, quantity: e.quantity, unit: e.unit });
  }
  return {
    week,
    extras: extras.map(clean).sort((a, b) => (a.addedAt < b.addedAt ? -1 : 1)),
    marks: Object.fromEntries(marks.map((m) => [m.key, m.mark])),
    recent,
  };
});

router.on('POST', '/grocery/:week/extras', async ({ params, body, user, deps }) => {
  const week = weekParam(params.week);
  const input = parseExtra(body);
  const key = groceryKey(input.name, input.unit);
  // Adding something that's already on the à la carte list adds to its amount.
  const existing = (await deps.store.query<ExtraItem>('EXTRA', { beginsWith: `${week}#` })).find(
    (e) => groceryKey(e.name, e.unit) === key,
  );
  const extra: ExtraItem = existing
    ? { ...clean(existing), quantity: existing.quantity + input.quantity }
    : { ...input, id: deps.newId(), week, addedBy: user.id, addedAt: deps.now().toISOString() };
  await deps.store.put('EXTRA', extraSk(week, extra.id), extra);
  // A line that was removed or ticked off comes back when you add to it.
  await deps.store.delete('GROCERYMARK', markSk(week, key));
  return extra;
});

router.on('PUT', '/grocery/:week/extras/:id', async ({ params, body, deps }) => {
  const week = weekParam(params.week);
  const existing = await deps.store.get<ExtraItem>('EXTRA', extraSk(week, params.id));
  if (!existing) throw notFound('Item');
  const extra: ExtraItem = { ...clean(existing), ...parseExtra(body) };
  await deps.store.put('EXTRA', extraSk(week, extra.id), extra);
  return extra;
});

router.on('DELETE', '/grocery/:week/extras/:id', async ({ params, deps }) => {
  await deps.store.delete('EXTRA', extraSk(weekParam(params.week), params.id));
});

router.on('PUT', '/grocery/:week/marks', async ({ params, body, deps }) => {
  const week = weekParam(params.week);
  const o = asObject(body);
  const key = str(o.key, 'key', { min: 1, max: 200 });
  if (o.mark === null) {
    await deps.store.delete('GROCERYMARK', markSk(week, key));
    return;
  }
  if (o.mark !== 'checked' && o.mark !== 'removed') throw badRequest('mark must be checked, removed or null');
  await deps.store.put('GROCERYMARK', markSk(week, key), { key, mark: o.mark });
});

router.on('POST', '/grocery/:week/uncheck-all', async ({ params, deps }) => {
  const week = weekParam(params.week);
  const marks = await deps.store.query<StoredMark>('GROCERYMARK', { beginsWith: `${week}#` });
  await Promise.all(marks.filter((m) => m.mark === 'checked').map((m) => deps.store.delete('GROCERYMARK', m.sk)));
});

// ---------- to-dos ----------

async function parseTodo(body: unknown, deps: Deps): Promise<TodoInput> {
  const o = asObject(body);
  const members = await memberIds(deps);

  const rawAssignees = o.assignees ?? [];
  if (!Array.isArray(rawAssignees)) throw badRequest('Assignees must be a list');
  const assignees = [...new Set(rawAssignees)].map((a) => {
    if (typeof a !== 'string' || !members.has(a)) throw badRequest('Unknown assignee');
    return a;
  });

  const rawReminders = o.reminders ?? [];
  if (!Array.isArray(rawReminders)) throw badRequest('Reminders must be a list');
  const reminders = [...new Set(rawReminders)]
    .map((r) => {
      if (typeof r !== 'number' || !REMINDER_MINUTES.includes(r)) throw badRequest('Unknown reminder option');
      return r;
    })
    .sort((a, b) => a - b);

  return {
    title: str(o.title, 'Title', { min: 1, max: 200 }),
    notes: o.notes == null ? '' : str(o.notes, 'Notes', { max: 2000 }),
    dueAt: o.dueAt == null || o.dueAt === '' ? null : isoTimestamp(o.dueAt, 'Due date'),
    assignees,
    reminders,
  };
}

/** Open to-dos first by due date (no date last), then oldest first. */
function compareTodos(a: StoredTodo, b: StoredTodo): number {
  if (a.dueAt && b.dueAt && a.dueAt !== b.dueAt) return a.dueAt < b.dueAt ? -1 : 1;
  if (a.dueAt && !b.dueAt) return -1;
  if (!a.dueAt && b.dueAt) return 1;
  return a.createdAt < b.createdAt ? -1 : 1;
}

router.on('GET', '/todos', async ({ deps }) =>
  (await deps.store.query<StoredTodo>('TODO')).sort(compareTodos).map(clean),
);

router.on('GET', '/todos/history', async ({ query, deps }) => {
  const limit = query.limit ? Math.min(Math.max(Number(query.limit) || 100, 1), 500) : 200;
  return (await deps.store.query<StoredTodo>('TODO_DONE', { reverse: true, limit })).map(clean);
});

router.on('POST', '/todos', async ({ body, user, deps }) => {
  const now = deps.now().toISOString();
  let todo: StoredTodo = {
    ...(await parseTodo(body, deps)),
    id: deps.newId(),
    createdBy: user.id,
    createdAt: now,
    updatedAt: now,
    completedAt: null,
    completedBy: null,
  };
  todo = await syncReminders(deps, todo);
  await deps.store.put('TODO', todo.id, todo);
  return clean(todo);
});

router.on('PUT', '/todos/:id', async ({ params, body, deps }) => {
  const existing = await deps.store.get<StoredTodo>('TODO', params.id);
  if (!existing) throw notFound('To-do');
  let todo: StoredTodo = { ...existing, ...(await parseTodo(body, deps)), updatedAt: deps.now().toISOString() };
  todo = await syncReminders(deps, todo);
  await deps.store.put('TODO', todo.id, todo);
  return clean(todo);
});

router.on('DELETE', '/todos/:id', async ({ params, deps }) => {
  const existing = await deps.store.get<StoredTodo>('TODO', params.id);
  if (!existing) return;
  await clearReminders(deps, existing);
  await deps.store.delete('TODO', params.id);
});

router.on('POST', '/todos/:id/complete', async ({ params, user, deps }) => {
  const existing = await deps.store.get<StoredTodo>('TODO', params.id);
  if (!existing) throw notFound('To-do');
  await clearReminders(deps, existing);
  const done: StoredTodo = { ...clean(existing), completedAt: deps.now().toISOString(), completedBy: user.id };
  await deps.store.put('TODO_DONE', `${done.completedAt}#${done.id}`, done);
  await deps.store.delete('TODO', done.id);
  return done;
});

router.on('POST', '/todos/:id/reopen', async ({ params, body, deps }) => {
  const completedAt = isoTimestamp(asObject(body).completedAt, 'completedAt');
  const sk = `${completedAt}#${params.id}`;
  const existing = await deps.store.get<StoredTodo>('TODO_DONE', sk);
  if (!existing) throw notFound('Completed to-do');
  let todo: StoredTodo = {
    ...clean(existing),
    completedAt: null,
    completedBy: null,
    updatedAt: deps.now().toISOString(),
  };
  todo = await syncReminders(deps, todo);
  await deps.store.put('TODO', todo.id, todo);
  await deps.store.delete('TODO_DONE', sk);
  return clean(todo);
});

// ---------- push notifications ----------

const endpointKey = (memberId: string, endpoint: string) =>
  `${memberId}#${createHash('sha256').update(endpoint).digest('hex').slice(0, 32)}`;

function parseSubscription(value: unknown): PushSubscriptionJSON {
  const o = asObject(value);
  const keys = asObject(o.keys);
  if (typeof o.endpoint !== 'string' || !o.endpoint.startsWith('https://')) throw badRequest('Invalid endpoint');
  return {
    endpoint: o.endpoint,
    keys: { p256dh: str(keys.p256dh, 'p256dh', { min: 1, max: 500 }), auth: str(keys.auth, 'auth', { min: 1, max: 500 }) },
  };
}

router.on('GET', '/push/key', async ({ deps }) => ({ publicKey: await deps.push.publicKey() }));

router.on('POST', '/push/subscriptions', async ({ body, user, deps }) => {
  const subscription = parseSubscription(asObject(body).subscription);
  await deps.store.put('PUSHSUB', endpointKey(user.id, subscription.endpoint), {
    memberId: user.id,
    subscription,
    createdAt: deps.now().toISOString(),
  });
});

router.on('POST', '/push/unsubscribe', async ({ body, user, deps }) => {
  const { endpoint } = asObject(body);
  if (typeof endpoint !== 'string') throw badRequest('endpoint is required');
  await deps.store.delete('PUSHSUB', endpointKey(user.id, endpoint));
});

router.on('POST', '/push/test', async ({ user, deps }) => {
  const sent = await sendToMember(deps, user.id, {
    title: 'CompanionSuite',
    body: 'Notifications are working 🎉',
    url: '/settings',
    tag: 'test',
  });
  return { sent };
});

// ---------- fun ideas ----------

const FUN_CATEGORY_IDS: readonly string[] = FUN_CATEGORIES.map((c) => c.id);

function parseFun(body: unknown): FunIdeaInput {
  const o = asObject(body);
  if (!FUN_CATEGORY_IDS.includes(o.category as string)) throw badRequest('Unknown category');
  return {
    title: str(o.title, 'Title', { min: 1, max: 120 }),
    category: o.category as FunCategory,
    notes: o.notes == null ? '' : str(o.notes, 'Notes', { max: 2000 }),
  };
}

async function getFun(deps: Deps, id: string): Promise<FunIdea> {
  const idea = await deps.store.get<FunIdea>('FUN', id);
  if (!idea) throw notFound('Idea');
  return clean(idea);
}

/** Ideas newest first; done ones by the date you did them, newest first. */
router.on('GET', '/fun', async ({ deps }) =>
  (await deps.store.query<FunIdea>('FUN'))
    .map(clean)
    .sort((a, b) => {
      const ka = a.doneOn ?? a.createdAt;
      const kb = b.doneOn ?? b.createdAt;
      return ka < kb ? 1 : ka > kb ? -1 : 0;
    }),
);

router.on('POST', '/fun', async ({ body, user, deps }) => {
  const now = deps.now().toISOString();
  const idea: FunIdea = {
    ...parseFun(body),
    id: deps.newId(),
    createdBy: user.id,
    createdAt: now,
    updatedAt: now,
    doneOn: null,
    doneBy: null,
  };
  await deps.store.put('FUN', idea.id, idea);
  return idea;
});

router.on('PUT', '/fun/:id', async ({ params, body, deps }) => {
  const idea: FunIdea = { ...(await getFun(deps, params.id)), ...parseFun(body), updatedAt: deps.now().toISOString() };
  await deps.store.put('FUN', idea.id, idea);
  return idea;
});

router.on('POST', '/fun/:id/done', async ({ params, body, user, deps }) => {
  const { doneOn } = asObject(body);
  if (!isISODate(doneOn)) throw badRequest('doneOn must be a date (YYYY-MM-DD)');
  const idea: FunIdea = { ...(await getFun(deps, params.id)), doneOn, doneBy: user.id, updatedAt: deps.now().toISOString() };
  await deps.store.put('FUN', idea.id, idea);
  return idea;
});

router.on('POST', '/fun/:id/undone', async ({ params, deps }) => {
  const idea: FunIdea = { ...(await getFun(deps, params.id)), doneOn: null, doneBy: null, updatedAt: deps.now().toISOString() };
  await deps.store.put('FUN', idea.id, idea);
  return idea;
});

router.on('DELETE', '/fun/:id', async ({ params, deps }) => {
  await deps.store.delete('FUN', params.id);
});

// ---------- important dates ----------

const DATE_KIND_IDS: readonly string[] = DATE_KINDS.map((k) => k.id);

function parseImportantDate(body: unknown): ImportantDateInput {
  const o = asObject(body);
  if (!isISODate(o.date)) throw badRequest('Date must be YYYY-MM-DD');
  if (typeof o.yearly !== 'boolean') throw badRequest('Choose every year or one time');
  if (!DATE_KIND_IDS.includes(o.kind as string)) throw badRequest('Unknown kind of date');
  return {
    title: str(o.title, 'Title', { min: 1, max: 100 }),
    date: o.date,
    yearly: o.yearly,
    kind: o.kind as DateKind,
    notes: o.notes == null ? '' : str(o.notes, 'Notes', { max: 1000 }),
  };
}

router.on('GET', '/dates', async ({ deps }) => (await deps.store.query<ImportantDate>('DATE')).map(clean));

router.on('POST', '/dates', async ({ body, user, deps }) => {
  const now = deps.now().toISOString();
  const item: ImportantDate = {
    ...parseImportantDate(body),
    id: deps.newId(),
    createdBy: user.id,
    createdAt: now,
    updatedAt: now,
  };
  await deps.store.put('DATE', item.id, item);
  return item;
});

router.on('PUT', '/dates/:id', async ({ params, body, deps }) => {
  const existing = await deps.store.get<ImportantDate>('DATE', params.id);
  if (!existing) throw notFound('Date');
  const item: ImportantDate = { ...clean(existing), ...parseImportantDate(body), updatedAt: deps.now().toISOString() };
  await deps.store.put('DATE', item.id, item);
  return item;
});

router.on('DELETE', '/dates/:id', async ({ params, deps }) => {
  await deps.store.delete('DATE', params.id);
});
