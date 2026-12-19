import { beforeEach, describe, expect, it } from 'vitest';
import type {
  ChoreAssignment,
  ChoreWeek,
  Completion,
  ExtraItem,
  FunIdea,
  GroceryWeek,
  HouseholdSettings,
  ImportantDate,
  MealCook,
  MealLayout,
  MealPlan,
  Recipe,
  Summary,
  Todo,
} from '../../shared/types';
import { router } from '../src/app';
import type { Deps, PushPayload } from '../src/http';
import { sendDueReminders } from '../src/reminders';
import { MemoryStore } from '../src/store';

const SEAN = { id: 'sean', name: 'Sean' };
const PARTNER = { id: 'partner', name: 'Partner' };

let clock: Date;
let deps: Deps;
let pushed: { endpoint: string; payload: PushPayload }[];
let goneEndpoints: Set<string>;

beforeEach(() => {
  clock = new Date('2026-11-04T18:00:00Z'); // Wednesday
  pushed = [];
  goneEndpoints = new Set();
  let n = 0;
  deps = {
    store: new MemoryStore(),
    members: async () => [SEAN, PARTNER],
    push: {
      publicKey: async () => 'test-key',
      send: async (sub, payload) => {
        if (goneEndpoints.has(sub.endpoint)) return 'gone';
        pushed.push({ endpoint: sub.endpoint, payload });
        return 'sent';
      },
    },
    now: () => clock,
    newId: () => `id${++n}`,
  };
});

async function call<T = unknown>(method: string, path: string, body?: unknown, user = SEAN) {
  const url = new URL(path, 'http://x');
  const res = await router.handle(
    { method, path: url.pathname, query: Object.fromEntries(url.searchParams), body, user },
    deps,
  );
  return res as { status: number; body: T };
}

async function ok<T>(method: string, path: string, body?: unknown, user = SEAN): Promise<T> {
  const res = await call<T>(method, path, body, user);
  expect(res.status, JSON.stringify(res.body)).toBeLessThan(300);
  return res.body;
}

describe('chores', () => {
  it('tracks weekly completions and history', async () => {
    const vacuum = await ok<{ id: string }>('POST', '/chores', {
      name: 'Vacuum',
      cadenceWeeks: 1,
      startWeek: '2026-10-26',
    });
    await ok('PUT', `/chores/${vacuum.id}/completions/2026-10-26`, { completedBy: 'partner' });
    await ok('PUT', `/chores/${vacuum.id}/completions/2026-11-02`, { completedBy: 'sean' });

    const week = await ok<ChoreWeek>('GET', '/chores/week/2026-11-02');
    expect(week.due).toHaveLength(1);
    expect(week.due[0].completion?.completedBy).toBe('sean');
    expect(week.due[0].last?.completedBy).toBe('partner');

    const summary = await ok<Summary>('GET', '/summary?week=2026-11-02');
    expect(summary).toMatchObject({ choresDue: 1, choresLeft: 0 });

    // Undo, then the week shows it as not done.
    await ok('DELETE', `/chores/${vacuum.id}/completions/2026-11-02`);
    expect((await ok<ChoreWeek>('GET', '/chores/week/2026-11-02')).due[0].completion).toBeNull();

    const history = await ok<Completion[]>('GET', '/completions?from=2026-10-19&to=2026-11-02');
    expect(history.map((c) => c.week)).toEqual(['2026-10-26']);
  });

  it('keeps completion history after the chore is deleted', async () => {
    const chore = await ok<{ id: string }>('POST', '/chores', { name: 'Dust', cadenceWeeks: 1, startWeek: '2026-11-02' });
    await ok('PUT', `/chores/${chore.id}/completions/2026-11-02`, { completedBy: 'sean' });
    await ok('DELETE', `/chores/${chore.id}`);
    const history = await ok<Completion[]>('GET', '/completions?from=2026-11-02&to=2026-11-02');
    expect(history[0].choreName).toBe('Dust');
  });

  it('lets either person assign a chore for the week without completing it', async () => {
    const vacuum = await ok<{ id: string }>('POST', '/chores', { name: 'Vacuum', cadenceWeeks: 1, startWeek: '2026-11-02' });
    const assignment = await ok<ChoreAssignment>('PUT', `/chores/${vacuum.id}/assignments/2026-11-02`, { assignedTo: 'sean' }, PARTNER);
    expect(assignment).toMatchObject({ assignedTo: 'sean', assignedBy: 'partner', week: '2026-11-02' });

    let week = await ok<ChoreWeek>('GET', '/chores/week/2026-11-02');
    expect(week.due[0]).toMatchObject({ completion: null, assignment: { assignedTo: 'sean' } });
    expect((await ok<Summary>('GET', '/summary?week=2026-11-02')).choresLeft).toBe(1); // assigned isn't done

    // Reassign, then it's only for that week.
    await ok('PUT', `/chores/${vacuum.id}/assignments/2026-11-02`, { assignedTo: 'partner' });
    expect((await ok<ChoreWeek>('GET', '/chores/week/2026-11-02')).due[0].assignment?.assignedTo).toBe('partner');
    expect((await ok<ChoreWeek>('GET', '/chores/week/2026-11-09')).due[0].assignment).toBeNull();

    // Completing keeps the assignment; clearing removes it.
    await ok('PUT', `/chores/${vacuum.id}/completions/2026-11-02`, { completedBy: 'partner' });
    week = await ok<ChoreWeek>('GET', '/chores/week/2026-11-02');
    expect(week.due[0]).toMatchObject({ completion: { completedBy: 'partner' }, assignment: { assignedTo: 'partner' } });
    await ok('DELETE', `/chores/${vacuum.id}/assignments/2026-11-02`);
    expect((await ok<ChoreWeek>('GET', '/chores/week/2026-11-02')).due[0].assignment).toBeNull();

    expect((await call('PUT', `/chores/${vacuum.id}/assignments/2026-11-02`, { assignedTo: 'stranger' })).status).toBe(400);
    expect((await call('PUT', `/chores/${vacuum.id}/assignments/2026-11-03`, { assignedTo: 'sean' })).status).toBe(400);
    expect((await call('PUT', '/chores/nope/assignments/2026-11-02', { assignedTo: 'sean' })).status).toBe(404);
  });

  it('rejects bad input', async () => {
    expect((await call('POST', '/chores', { name: '', startWeek: '2026-11-02' })).status).toBe(400);
    expect((await call('POST', '/chores', { name: 'X', startWeek: '2026-11-03' })).status).toBe(400);
    expect((await call('POST', '/chores', { name: 'X', cadenceWeeks: 0, startWeek: '2026-11-02' })).status).toBe(400);
    const chore = await ok<{ id: string }>('POST', '/chores', { name: 'X', startWeek: '2026-11-02' });
    expect((await call('PUT', `/chores/${chore.id}/completions/2026-11-02`, { completedBy: 'stranger' })).status).toBe(
      400,
    );
    expect((await call('GET', '/chores/week/2026-11-04')).status).toBe(400);
    expect((await call('GET', '/nope')).status).toBe(404);
    expect((await call('PATCH', '/chores')).status).toBe(405);
  });
});

describe('household settings', () => {
  it('shares the week start day between both people', async () => {
    expect(await ok<HouseholdSettings>('GET', '/settings')).toEqual({ weekStartDay: 1 });
    expect(await ok<HouseholdSettings>('PUT', '/settings', { weekStartDay: 6 })).toEqual({ weekStartDay: 6 });
    expect(await ok<HouseholdSettings>('GET', '/settings', undefined, PARTNER)).toEqual({ weekStartDay: 6 });

    for (const bad of [7, -1, 1.5, '6', null]) {
      expect((await call('PUT', '/settings', { weekStartDay: bad })).status).toBe(400);
    }
  });

  it('uses the week start day when the client doesn’t name a week', async () => {
    const chore = await ok<{ id: string }>('POST', '/chores', { name: 'Bins', cadenceWeeks: 1, startWeek: '2026-11-02' });
    await ok('PUT', `/chores/${chore.id}/completions/2026-11-09`, { completedBy: 'sean' });
    clock = new Date('2026-11-07T18:00:00Z'); // Saturday
    expect((await ok<Summary>('GET', '/summary')).choresLeft).toBe(1); // Monday weeks: still Nov 2
    await ok('PUT', '/settings', { weekStartDay: 6 });
    expect((await ok<Summary>('GET', '/summary')).choresLeft).toBe(0); // Saturday weeks: Nov 9 has begun
  });
});

describe('meals', () => {
  it('tags recipes as core meals or components', async () => {
    const lasagna = await ok<Recipe>('POST', '/recipes', { name: 'Lasagna', ingredients: [], kind: 'core' });
    const rice = await ok<Recipe>('POST', '/recipes', { name: 'Rice', ingredients: [], kind: 'component' });
    const plain = await ok<Recipe>('POST', '/recipes', { name: 'Soup', ingredients: [] });
    expect([lasagna.kind, rice.kind, plain.kind]).toEqual(['core', 'component', null]);

    expect((await ok<Recipe>('PUT', `/recipes/${lasagna.id}`, { ...lasagna, kind: null })).kind).toBeNull();
    expect((await call('POST', '/recipes', { name: 'X', ingredients: [], kind: 'side' })).status).toBe(400);

    // Recipes saved before tags existed come back untagged.
    await deps.store.put('RECIPE', 'old', { id: 'old', name: 'Old', ingredients: [], notes: '', createdAt: '', updatedAt: '' });
    expect((await ok<Recipe[]>('GET', '/recipes')).find((r) => r.id === 'old')!.kind).toBeNull();
  });

  it('customizes core meals and plans components', async () => {
    const layout = await ok<MealLayout>('GET', '/meal-layout');
    expect(layout.meals.map((m) => m.name)).toEqual(['Breakfast', 'Lunch', 'Dinner', 'Filler']);

    const chili = await ok<Recipe>('POST', '/recipes', { name: 'Chili', ingredients: [] });
    const thighs = await ok<Recipe>('POST', '/recipes', { name: 'Chicken thighs', ingredients: [], kind: 'component' });
    await ok('PUT', '/meals/2026-11-02', { slots: { lunch: chili.id, filler: chili.id } });

    // Rename Filler, drop Lunch, split Dinner into components, add a Snack.
    const saved = await ok<MealLayout>('PUT', '/meal-layout', {
      meals: [
        { id: 'breakfast', name: 'Breakfast', components: [] },
        { id: 'dinner', name: 'Dinner', components: [{ name: 'Protein' }, { name: 'Carb' }] },
        { id: 'filler', name: 'Snacks', components: [] },
        { name: 'Dessert', components: [] },
      ],
    });
    expect(saved.meals.map((m) => m.name)).toEqual(['Breakfast', 'Dinner', 'Snacks', 'Dessert']);
    const [protein, carb] = saved.meals[1].components;
    expect(protein.id).toBeTruthy();
    expect(carb.id).not.toBe(protein.id);
    expect(await ok<MealLayout>('GET', '/meal-layout', undefined, PARTNER)).toEqual(saved);

    // The renamed meal keeps its recipe; the removed one drops out.
    let plan = await ok<MealPlan>('GET', '/meals/2026-11-02');
    expect(plan.slots).toEqual({
      breakfast: null,
      dinner: null,
      [protein.id]: null,
      [carb.id]: null,
      filler: chili.id,
      [saved.meals[3].id]: null,
    });

    plan = await ok<MealPlan>('PUT', '/meals/2026-11-02', {
      slots: { ...plan.slots, [protein.id]: thighs.id, lunch: chili.id }, // lunch is ignored now
      scale: { [protein.id]: 2 },
    });
    expect(plan.slots[protein.id]).toBe(thighs.id);
    expect(plan.slots).not.toHaveProperty('lunch');
    expect(plan.scale[protein.id]).toBe(2);
    expect(await ok<Summary>('GET', '/summary?week=2026-11-02')).toMatchObject({ mealsPlanned: 2, mealsTotal: 4 });
  });

  it('lets either person say who’s making each meal and component', async () => {
    const chili = await ok<Recipe>('POST', '/recipes', { name: 'Chili', ingredients: [] });
    const layout = await ok<MealLayout>('PUT', '/meal-layout', {
      meals: [
        { id: 'lunch', name: 'Lunch', components: [] },
        { id: 'dinner', name: 'Dinner', components: [{ id: 'protein', name: 'Protein' }, { id: 'carb', name: 'Carb' }] },
      ],
    });
    expect(layout.meals).toHaveLength(2);
    expect((await ok<MealPlan>('GET', '/meals/2026-11-02')).cooks).toEqual({});

    // Before any recipe is picked, and on a component.
    const cook = await ok<MealCook>('PUT', '/meals/2026-11-02/cooks/dinner', { cook: 'sean' }, PARTNER);
    expect(cook).toMatchObject({ week: '2026-11-02', slotId: 'dinner', cook: 'sean', assignedBy: 'partner' });
    await ok('PUT', '/meals/2026-11-02/cooks/protein', { cook: 'partner' });
    expect((await ok<MealPlan>('GET', '/meals/2026-11-02', undefined, PARTNER)).cooks).toEqual({
      dinner: 'sean',
      protein: 'partner',
    });

    // Picking recipes keeps the cooks; changing a cook only touches that week.
    const plan = await ok<MealPlan>('PUT', '/meals/2026-11-02', { slots: { lunch: chili.id } });
    expect(plan.cooks).toEqual({ dinner: 'sean', protein: 'partner' });
    await ok('PUT', '/meals/2026-11-02/cooks/dinner', { cook: 'partner' });
    expect((await ok<MealPlan>('GET', '/meals/2026-11-02')).cooks.dinner).toBe('partner');
    expect((await ok<MealPlan>('GET', '/meals/2026-11-09')).cooks).toEqual({});

    // Clearing, and meals removed from the layout drop out.
    await ok('DELETE', '/meals/2026-11-02/cooks/dinner');
    await ok('PUT', '/meal-layout', { meals: [{ id: 'lunch', name: 'Lunch', components: [] }] });
    expect((await ok<MealPlan>('GET', '/meals/2026-11-02')).cooks).toEqual({});

    expect((await call('PUT', '/meals/2026-11-02/cooks/lunch', { cook: 'stranger' })).status).toBe(400);
    expect((await call('PUT', '/meals/2026-11-02/cooks/protein', { cook: 'sean' })).status).toBe(404);
    expect((await call('PUT', '/meals/2026-11-03/cooks/lunch', { cook: 'sean' })).status).toBe(400);
  });

  it('validates meal layouts', async () => {
    const meal = (name: string, extra = {}) => ({ name, components: [], ...extra });
    const bad = async (meals: unknown) => (await call('PUT', '/meal-layout', { meals })).status;
    expect(await bad([])).toBe(400);
    expect(await bad([meal('')])).toBe(400);
    expect(await bad([meal('X'.repeat(41))])).toBe(400);
    expect(await bad(Array.from({ length: 13 }, (_, i) => meal(`Meal ${i}`)))).toBe(400);
    expect(await bad([meal('A', { id: 'same' }), meal('B', { id: 'same' })])).toBe(400);
    expect(await bad([meal('A', { id: 'has space' })])).toBe(400);
    expect(await bad([meal('A', { components: [{ name: '' }] })])).toBe(400);
    expect(await bad([meal('A', { components: Array.from({ length: 9 }, (_, i) => ({ name: `C${i}` })) })])).toBe(400);
    expect(await bad('nope')).toBe(400);
  });

  it('still accepts recipes saved with older units', async () => {
    const legacy = await ok<Recipe>('POST', '/recipes', {
      name: 'Old favorite',
      ingredients: [{ name: 'Flour', quantity: 2, unit: 'cup' }],
    });
    expect(legacy.ingredients[0].unit).toBe('cup');
  });

  it('saves recipes and weekly plans', async () => {
    const recipe = await ok<Recipe>('POST', '/recipes', {
      name: 'Chili',
      ingredients: [{ name: 'Beans', quantity: 2, unit: 'can' }],
      notes: 'Simmer 1 hour',
    });
    const edited = await ok<Recipe>('PUT', `/recipes/${recipe.id}`, {
      ...recipe,
      ingredients: [...recipe.ingredients, { name: 'Onion', quantity: 1, unit: 'each' }],
    });
    expect(edited.ingredients).toHaveLength(2);
    expect(edited.createdAt).toBe(recipe.createdAt);

    const empty = await ok<MealPlan>('GET', '/meals/2026-11-02');
    expect(empty.slots).toEqual({ breakfast: null, lunch: null, dinner: null, filler: null });

    const plan = await ok<MealPlan>('PUT', '/meals/2026-11-02', { slots: { dinner: recipe.id, lunch: null } });
    expect(plan.slots.dinner).toBe(recipe.id);
    expect((await ok<Summary>('GET', '/summary?week=2026-11-02')).mealsPlanned).toBe(1);

    expect((await call('PUT', '/meals/2026-11-02', { slots: { dinner: 'nope' } })).status).toBe(400);

    // Portions: saved with the plan, kept when other slots change, reset when the recipe changes.
    expect(plan.scale).toEqual({ breakfast: 1, lunch: 1, dinner: 1, filler: 1 });
    const oats = await ok<Recipe>('POST', '/recipes', { name: 'Oats', ingredients: [{ name: 'Oats', quantity: 1, unit: 'package' }] });
    let scaled = await ok<MealPlan>('PUT', '/meals/2026-11-02', {
      slots: { dinner: recipe.id },
      scale: { dinner: 1.5 },
    });
    expect(scaled.scale.dinner).toBe(1.5);
    scaled = await ok<MealPlan>('PUT', '/meals/2026-11-02', { slots: { dinner: recipe.id, breakfast: oats.id } });
    expect(scaled.scale).toMatchObject({ dinner: 1.5, breakfast: 1 });
    scaled = await ok<MealPlan>('PUT', '/meals/2026-11-02', { slots: { dinner: oats.id, breakfast: oats.id } });
    expect(scaled.scale.dinner).toBe(1);
    expect((await ok<MealPlan>('GET', '/meals/2026-11-02')).scale.dinner).toBe(1);
    expect(
      (await call('PUT', '/meals/2026-11-02', { slots: { dinner: recipe.id }, scale: { dinner: 50 } })).status,
    ).toBe(400);
    expect(
      (await call('POST', '/recipes', { name: 'Bad', ingredients: [{ name: 'X', quantity: 1, unit: 'bucket' }] }))
        .status,
    ).toBe(400);
  });
});

describe('grocery week', () => {
  it('keeps à la carte items per week, merges repeats and suggests recent ones', async () => {
    const shampoo = await ok<ExtraItem>('POST', '/grocery/2026-11-02/extras', { name: 'Shampoo', quantity: 1, unit: 'each' });
    await ok('POST', '/grocery/2026-11-02/extras', { name: ' shampoo ', quantity: 1, unit: 'each' }, PARTNER);
    let week = await ok<GroceryWeek>('GET', '/grocery/2026-11-02');
    expect(week.extras).toEqual([expect.objectContaining({ id: shampoo.id, name: 'Shampoo', quantity: 2, addedBy: 'sean' })]);

    // Next week starts empty but offers last week's items.
    week = await ok<GroceryWeek>('GET', '/grocery/2026-11-09');
    expect(week.extras).toEqual([]);
    expect(week.recent).toEqual([{ name: 'Shampoo', quantity: 2, unit: 'each' }]);
    await ok('POST', '/grocery/2026-11-09/extras', { name: 'Paper towels', quantity: 1, unit: 'package' });
    await ok('POST', '/grocery/2026-11-09/extras', { name: 'Shampoo', quantity: 1, unit: 'each' });
    week = await ok<GroceryWeek>('GET', '/grocery/2026-11-09');
    expect(week.extras.map((e) => e.name)).toEqual(['Paper towels', 'Shampoo']);
    expect(week.recent).toEqual([]); // already on this week's list

    const towels = week.extras[0];
    const edited = await ok<ExtraItem>('PUT', `/grocery/2026-11-09/extras/${towels.id}`, { ...towels, quantity: 2 });
    expect(edited.quantity).toBe(2);
    await ok('DELETE', `/grocery/2026-11-09/extras/${towels.id}`);
    expect((await ok<GroceryWeek>('GET', '/grocery/2026-11-09')).extras.map((e) => e.name)).toEqual(['Shampoo']);

    expect((await call('POST', '/grocery/2026-11-09/extras', { name: 'X', quantity: 1, unit: 'cup' })).status).toBe(400);
    expect((await call('POST', '/grocery/2026-11-09/extras', { name: '', quantity: 1, unit: 'each' })).status).toBe(400);
    expect((await call('POST', '/grocery/2026-11-10/extras', { name: 'X', unit: 'each' })).status).toBe(400);
  });

  it('shares checked and removed lines between both people', async () => {
    await ok('PUT', '/grocery/2026-11-02/marks', { key: 'milk|each', mark: 'checked' });
    await ok('PUT', '/grocery/2026-11-02/marks', { key: 'eggs|each', mark: 'removed' }, PARTNER);
    await ok('PUT', '/grocery/2026-11-02/marks', { key: 'bread|package', mark: 'checked' }, PARTNER);
    expect((await ok<GroceryWeek>('GET', '/grocery/2026-11-02')).marks).toEqual({
      'milk|each': 'checked',
      'eggs|each': 'removed',
      'bread|package': 'checked',
    });
    expect((await ok<GroceryWeek>('GET', '/grocery/2026-11-09')).marks).toEqual({}); // per week

    await ok('PUT', '/grocery/2026-11-02/marks', { key: 'bread|package', mark: null });
    await ok('POST', '/grocery/2026-11-02/uncheck-all');
    expect((await ok<GroceryWeek>('GET', '/grocery/2026-11-02')).marks).toEqual({ 'eggs|each': 'removed' });

    // Adding an à la carte item brings a removed line back.
    await ok('POST', '/grocery/2026-11-02/extras', { name: 'Eggs', quantity: 12, unit: 'each' });
    expect((await ok<GroceryWeek>('GET', '/grocery/2026-11-02')).marks).toEqual({});

    expect((await call('PUT', '/grocery/2026-11-02/marks', { key: 'milk|each', mark: 'eaten' })).status).toBe(400);
    expect((await call('PUT', '/grocery/2026-11-02/marks', { key: '', mark: 'checked' })).status).toBe(400);
  });
});

describe('important dates', () => {
  const summary = (query = '&today=2026-11-13') => ok<Summary>('GET', `/summary?week=2026-11-09${query}`);

  it('saves dates and shows the soonest on the home screen', async () => {
    expect((await summary()).nextDate).toBeNull();
    const trip = await ok<ImportantDate>('POST', '/dates', { title: 'Lisbon trip', date: '2027-01-10', yearly: false, kind: 'trip' });
    await ok('POST', '/dates', { title: 'Her birthday', date: '1996-11-20', yearly: true, kind: 'birthday' }, PARTNER);
    await ok('POST', '/dates', { title: 'Old concert', date: '2026-10-01', yearly: false, kind: 'event' });

    expect((await summary()).nextDate).toEqual({ title: 'Her birthday', icon: '🎂', daysUntil: 7 });
    expect((await summary('')).nextDate).toBeNull(); // no "today", no countdown

    const edited = await ok<ImportantDate>('PUT', `/dates/${trip.id}`, { ...trip, date: '2026-11-14' });
    expect(edited).toMatchObject({ date: '2026-11-14', createdAt: trip.createdAt });
    expect((await summary()).nextDate).toEqual({ title: 'Lisbon trip', icon: '✈️', daysUntil: 1 });

    await ok('DELETE', `/dates/${trip.id}`);
    expect((await ok<ImportantDate[]>('GET', '/dates')).map((d) => d.title).sort()).toEqual(['Her birthday', 'Old concert']);
  });

  it('validates dates', async () => {
    const valid = { title: 'X', date: '2027-01-01', yearly: true, kind: 'event' };
    expect((await call('POST', '/dates', { ...valid, title: '' })).status).toBe(400);
    expect((await call('POST', '/dates', { ...valid, date: '2027-02-30' })).status).toBe(400);
    expect((await call('POST', '/dates', { ...valid, yearly: undefined })).status).toBe(400);
    expect((await call('POST', '/dates', { ...valid, kind: 'party' })).status).toBe(400);
    expect((await call('PUT', '/dates/nope', valid)).status).toBe(404);
  });
});

describe('fun ideas', () => {
  it('adds ideas, marks them done together, and restores them', async () => {
    const picnic = await ok<FunIdea>('POST', '/fun', { title: 'Picnic at the park', category: 'date', notes: '' });
    await ok('POST', '/fun', { title: 'Try the ramen place', category: 'food' }, PARTNER);
    expect((await ok<Summary>('GET', '/summary?week=2026-11-02')).funIdeas).toBe(2);

    const done = await ok<FunIdea>('POST', `/fun/${picnic.id}/done`, { doneOn: '2026-11-07' }, PARTNER);
    expect(done).toMatchObject({ doneOn: '2026-11-07', doneBy: 'partner' });
    expect((await ok<Summary>('GET', '/summary?week=2026-11-02')).funIdeas).toBe(1);

    const edited = await ok<FunIdea>('PUT', `/fun/${picnic.id}`, { title: 'Picnic + frisbee', category: 'activity' });
    expect(edited).toMatchObject({ title: 'Picnic + frisbee', doneOn: '2026-11-07' }); // editing keeps done state

    await ok('POST', `/fun/${picnic.id}/undone`);
    const all = await ok<FunIdea[]>('GET', '/fun');
    expect(all.every((i) => i.doneOn === null)).toBe(true);

    await ok('DELETE', `/fun/${picnic.id}`);
    expect((await ok<FunIdea[]>('GET', '/fun')).map((i) => i.title)).toEqual(['Try the ramen place']);
  });

  it('validates ideas', async () => {
    expect((await call('POST', '/fun', { title: '', category: 'date' })).status).toBe(400);
    expect((await call('POST', '/fun', { title: 'X', category: 'skydiving' })).status).toBe(400);
    const idea = await ok<FunIdea>('POST', '/fun', { title: 'X', category: 'other' });
    expect((await call('POST', `/fun/${idea.id}/done`, { doneOn: 'last week' })).status).toBe(400);
    expect((await call('POST', '/fun/nope/done', { doneOn: '2026-11-07' })).status).toBe(404);
  });
});

describe('to-dos and reminders', () => {
  async function subscribe(user = SEAN, endpoint = `https://push.example/${user.id}`) {
    await ok('POST', '/push/subscriptions', { subscription: { endpoint, keys: { p256dh: 'p', auth: 'a' } } }, user);
  }

  it('completes, records history, and reopens', async () => {
    const todo = await ok<Todo>('POST', '/todos', { title: 'Call the vet', assignees: [], reminders: [] });
    expect((await ok<Todo[]>('GET', '/todos')).map((t) => t.title)).toEqual(['Call the vet']);

    const done = await ok<Todo>('POST', `/todos/${todo.id}/complete`, undefined, PARTNER);
    expect(done.completedBy).toBe('partner');
    expect(await ok<Todo[]>('GET', '/todos')).toEqual([]);
    expect((await ok<Todo[]>('GET', '/todos/history'))[0].title).toBe('Call the vet');

    await ok('POST', `/todos/${todo.id}/reopen`, { completedAt: done.completedAt });
    expect(await ok<Todo[]>('GET', '/todos/history')).toEqual([]);
    expect((await ok<Todo[]>('GET', '/todos'))[0].completedAt).toBeNull();
  });

  it('sorts open to-dos by due date with undated last and counts overdue', async () => {
    await ok('POST', '/todos', { title: 'No date' });
    await ok('POST', '/todos', { title: 'Later', dueAt: '2026-11-10T17:00:00Z' });
    await ok('POST', '/todos', { title: 'Overdue', dueAt: '2026-11-01T17:00:00Z' });
    expect((await ok<Todo[]>('GET', '/todos')).map((t) => t.title)).toEqual(['Overdue', 'Later', 'No date']);
    expect((await ok<Summary>('GET', '/summary?week=2026-11-02')).todosOverdue).toBe(1);
  });

  it('sends reminders to the assignee only', async () => {
    await subscribe(SEAN);
    await subscribe(PARTNER);
    await ok('POST', '/todos', {
      title: 'Pay rent',
      dueAt: '2026-11-04T20:00:00Z',
      assignees: ['partner'],
      reminders: [0, 60],
    });

    clock = new Date('2026-11-04T19:00:30Z');
    expect(await sendDueReminders(deps)).toBe(1);
    expect(pushed).toEqual([
      expect.objectContaining({ endpoint: 'https://push.example/partner', payload: expect.objectContaining({ body: 'Due in 1 hour' }) }),
    ]);

    clock = new Date('2026-11-04T20:00:30Z');
    expect(await sendDueReminders(deps)).toBe(1);
    expect(pushed).toHaveLength(2);
    expect(await sendDueReminders(deps)).toBe(0); // nothing sent twice
  });

  it('sends reminders to everyone when unassigned', async () => {
    await subscribe(SEAN);
    await subscribe(PARTNER);
    await ok('POST', '/todos', { title: 'Trash night', dueAt: '2026-11-04T20:00:00Z', reminders: [0] });
    clock = new Date('2026-11-04T20:00:00Z');
    await sendDueReminders(deps);
    expect(pushed.map((p) => p.endpoint).sort()).toEqual(['https://push.example/partner', 'https://push.example/sean']);
  });

  it('cancels reminders when completed or rescheduled', async () => {
    await subscribe(SEAN);
    const a = await ok<Todo>('POST', '/todos', { title: 'A', dueAt: '2026-11-04T20:00:00Z', reminders: [0] });
    const b = await ok<Todo>('POST', '/todos', { title: 'B', dueAt: '2026-11-04T20:00:00Z', reminders: [0] });
    await ok('POST', `/todos/${a.id}/complete`);
    await ok('PUT', `/todos/${b.id}`, { ...b, dueAt: '2026-11-05T20:00:00Z' });

    clock = new Date('2026-11-04T20:01:00Z');
    expect(await sendDueReminders(deps)).toBe(0);
    clock = new Date('2026-11-05T20:00:00Z');
    expect(await sendDueReminders(deps)).toBe(1);
    expect(pushed.map((p) => p.payload.title)).toEqual(['B']);
  });

  it('drops dead push subscriptions', async () => {
    await subscribe(SEAN, 'https://push.example/old-phone');
    goneEndpoints.add('https://push.example/old-phone');
    expect(await ok<{ sent: number }>('POST', '/push/test')).toEqual({ sent: 0 });
    expect(await deps.store.query('PUSHSUB')).toEqual([]);
  });

  it('validates to-do input', async () => {
    expect((await call('POST', '/todos', { title: '' })).status).toBe(400);
    expect((await call('POST', '/todos', { title: 'X', assignees: ['stranger'] })).status).toBe(400);
    expect((await call('POST', '/todos', { title: 'X', reminders: [7] })).status).toBe(400);
    expect((await call('POST', '/todos', { title: 'X', dueAt: 'tomorrow-ish' })).status).toBe(400);
  });
});
