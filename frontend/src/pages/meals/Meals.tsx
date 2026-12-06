import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, Outlet } from 'react-router';
import { formatScale } from '../../../../shared/grocery';
import { countPlanned, mealSlots, type MealSlotInfo } from '../../../../shared/meals';
import type { MealPlan, MealSlots, Recipe } from '../../../../shared/types';
import { api } from '../../api';
import { ErrorNote, Loading, PageHeader, Tabs, WeekNav } from '../../components/ui';
import { useMealLayout, useWeekParam } from '../../hooks';
import { ExtrasCard, useGroceryWeek } from './Extras';
import { RecipePicker } from './RecipePicker';

const MEAL_ICONS: Record<string, string> = { breakfast: '🍳', lunch: '🥗', dinner: '🍝', filler: '🍎' };

/** Icon for a core meal: the original four keep theirs, added ones get a plate. */
export const mealIcon = (coreId: string | undefined) => (coreId && MEAL_ICONS[coreId]) || '🍽️';

export function MealsLayout() {
  return (
    <main className="page module-meals">
      <PageHeader title="Meals" />
      <Tabs
        tabs={[
          { to: '/meals', label: 'Meal prep', end: true },
          { to: '/meals/recipes', label: 'Recipes' },
        ]}
      />
      <Outlet />
    </main>
  );
}

function plannedText(filled: number, total: number): string {
  if (filled === 0) return 'Nothing planned yet';
  if (filled === total) return total === 1 ? 'Meal planned ✓' : `All ${total} meals planned ✓`;
  return `${filled} of ${total} meals planned`;
}

export function MealWeekView() {
  const [week, setWeek] = useWeekParam();
  const queryClient = useQueryClient();
  const key = ['meals', week];
  const plan = useQuery({ queryKey: key, queryFn: () => api.mealPlan(week) });
  const recipes = useQuery({ queryKey: ['recipes'], queryFn: api.recipes });
  const layout = useMealLayout();
  const grocery = useGroceryWeek(week);
  const [picking, setPicking] = useState<MealSlotInfo | null>(null);

  const save = useMutation({
    mutationFn: (slots: MealSlots) => api.saveMealPlan(week, slots),
    onMutate: async (slots) => {
      await queryClient.cancelQueries({ queryKey: key });
      const previous = queryClient.getQueryData<MealPlan>(key);
      queryClient.setQueryData<MealPlan>(key, (old) => old && { ...old, slots });
      return { previous };
    },
    onError: (_e, _v, ctx) => ctx?.previous && queryClient.setQueryData(key, ctx.previous),
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: key });
      queryClient.invalidateQueries({ queryKey: ['summary'] });
    },
  });

  const loading = plan.isLoading || recipes.isLoading || layout.isLoading;
  const error = plan.error ?? recipes.error ?? layout.error;
  const slots = plan.data?.slots;
  const recipeById = new Map((recipes.data ?? []).map((r) => [r.id, r]));
  const extraCount = grocery.data?.extras.length ?? 0;
  const ready = slots && recipes.data && layout.data;
  const filled = ready ? countPlanned(layout.data!, slots) : 0;

  function pick(recipeId: string | null) {
    if (!picking || !slots) return;
    save.mutate({ ...slots, [picking.id]: recipeId });
    setPicking(null);
  }

  return (
    <>
      <WeekNav week={week} onChange={setWeek} />
      {loading && <Loading />}
      {error && <ErrorNote error={error} />}
      {save.error && <ErrorNote error={save.error} />}

      {ready && (
        <>
          <div className="toolbar week-status">
            <p className="muted">{plannedText(filled, layout.data!.meals.length)}</p>
            <Link to="/meals/layout" className="btn btn-small btn-ghost">
              Customize meals
            </Link>
          </div>
          <ul className="list">
            {layout.data!.meals.map((core) => {
              const [coreSlot, ...componentSlots] = mealSlots({ meals: [core] });
              const partsPlanned = componentSlots.some((s) => slots[s.id]);
              return (
                <li key={core.id} className="meal-group">
                  <SlotRow
                    slot={coreSlot}
                    recipe={slots[core.id] ? recipeById.get(slots[core.id]!) : undefined}
                    scale={plan.data!.scale[core.id] ?? 1}
                    // A split meal can be planned through its parts alone.
                    emptyText={componentSlots.length > 0 ? 'Whole meal (optional)' : undefined}
                    planned={partsPlanned}
                    onOpen={() => setPicking(coreSlot)}
                  />
                  {componentSlots.length > 0 && (
                    <ul className="meal-components" aria-label={`${core.name} components`}>
                      {componentSlots.map((slot) => (
                        <SlotRow
                          key={slot.id}
                          slot={slot}
                          recipe={slots[slot.id] ? recipeById.get(slots[slot.id]!) : undefined}
                          scale={plan.data!.scale[slot.id] ?? 1}
                          onOpen={() => setPicking(slot)}
                        />
                      ))}
                    </ul>
                  )}
                </li>
              );
            })}
          </ul>

          {recipes.data!.length === 0 && (
            <div className="card card-center">
              <p>Add your meal-prep recipes with their ingredients, then pick one for each meal.</p>
              <Link to="/meals/recipes/new" className="btn btn-primary">
                Add a recipe
              </Link>
            </div>
          )}

          <ExtrasCard week={week} />

          {filled > 0 || extraCount > 0 ? (
            <Link to={`/meals/grocery/${week}`} className="btn btn-primary btn-block">
              🛒 Grocery list
            </Link>
          ) : (
            recipes.data!.length > 0 && <p className="hint center">Pick a meal or add an item to build a grocery list.</p>
          )}
        </>
      )}

      {picking && slots && recipes.data && (
        <RecipePicker
          slot={picking}
          recipes={recipes.data}
          selectedId={slots[picking.id] ?? null}
          onPick={pick}
          onClose={() => setPicking(null)}
        />
      )}
    </>
  );
}

function SlotRow({
  slot,
  recipe,
  scale,
  emptyText = 'Not planned',
  planned = false,
  onOpen,
}: {
  slot: MealSlotInfo;
  recipe: Recipe | undefined;
  scale: number;
  /** Shown when no recipe is picked. */
  emptyText?: string;
  /** Counts as planned without its own recipe (its components have some). */
  planned?: boolean;
  onOpen(): void;
}) {
  const isComponent = slot.component !== null;
  const Item = isComponent ? 'li' : 'div';
  return (
    <Item className={`slot-row${recipe || planned ? '' : ' unplanned'}${recipe ? '' : ' no-recipe'}${isComponent ? ' slot-component' : ''}`}>
      {isComponent ? (
        <span className="component-bullet" aria-hidden="true" />
      ) : (
        <span className="meal-icon" aria-hidden="true">
          {mealIcon(slot.core.id)}
        </span>
      )}
      <button type="button" className="slot-main" onClick={onOpen} aria-label={`${slot.label}: ${recipe?.name ?? 'not planned'}. Change`}>
        <span className="row-label">{slot.component?.name ?? slot.core.name}</span>
        <span className="slot-value">{recipe ? recipe.name : emptyText}</span>
        {recipe && (
          <span className="row-meta">
            {recipe.ingredients.length} ingredient{recipe.ingredients.length === 1 ? '' : 's'}
            {scale !== 1 && ` · ${formatScale(scale)} portion`}
          </span>
        )}
      </button>
      {recipe && (
        <Link to={`/meals/recipes/${recipe.id}`} className="btn btn-small btn-ghost">
          View
        </Link>
      )}
    </Item>
  );
}
