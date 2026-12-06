import type { CoreMeal, MealComponent, MealLayout, MealSlots, Recipe, RecipeKind } from './types';

/** The layout before anyone customizes it. Its ids match plans saved before layouts existed. */
export const DEFAULT_MEAL_LAYOUT: MealLayout = {
  meals: [
    { id: 'breakfast', name: 'Breakfast', components: [] },
    { id: 'lunch', name: 'Lunch', components: [] },
    { id: 'dinner', name: 'Dinner', components: [] },
    { id: 'filler', name: 'Filler', components: [] },
  ],
};

/** A place in the weekly plan that takes one recipe: a core meal or one of its components. */
export interface MealSlotInfo {
  id: string;
  core: CoreMeal;
  component: MealComponent | null;
  /** "Dinner" or "Dinner · Protein". */
  label: string;
  /** The recipe tag that suits this slot. */
  kind: RecipeKind;
}

/** Every slot in display order: each core meal followed by its components. */
export function mealSlots(layout: MealLayout): MealSlotInfo[] {
  return layout.meals.flatMap((core) => [
    { id: core.id, core, component: null, label: core.name, kind: 'core' as const },
    ...core.components.map((component) => ({
      id: component.id,
      core,
      component,
      label: `${core.name} · ${component.name}`,
      kind: 'component' as const,
    })),
  ]);
}

/** Core meals with a recipe picked for the meal itself or any of its components. */
export function countPlanned(layout: MealLayout, slots: MealSlots): number {
  return layout.meals.filter((core) => slots[core.id] || core.components.some((c) => slots[c.id])).length;
}

/** Recipes that match a tag filter (null = all recipes), by name. */
export function filterRecipes(recipes: Recipe[], kind: RecipeKind | null, search = ''): Recipe[] {
  const term = search.trim().toLowerCase();
  return recipes.filter(
    (r) =>
      (!kind || r.kind === kind) &&
      (!term || r.name.toLowerCase().includes(term) || r.ingredients.some((i) => i.name.toLowerCase().includes(term))),
  );
}
