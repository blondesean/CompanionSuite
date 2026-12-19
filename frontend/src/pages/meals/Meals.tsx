import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, Outlet } from 'react-router';
import { formatScale } from '../../../../shared/grocery';
import { countPlanned, mealSlots, type MealSlotInfo } from '../../../../shared/meals';
import type { MealPlan, MealSlots, Recipe } from '../../../../shared/types';
import { api } from '../../api';
import { ErrorNote, Loading, PageHeader, Tabs, useMembers, WeekNav } from '../../components/ui';
import { useMealLayout, useWeekParam } from '../../hooks';
import { ExtrasCard, useGroceryWeek } from './Extras';
import { RecipePicker } from './RecipePicker';

/** "recipes": tapping a meal picks its recipe. "cooks": tap who's making it. */
type Mode = 'recipes' | 'cooks';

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
  const { members, name, color } = useMembers();
  const [mode, setMode] = useState<Mode>('recipes');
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

  const setCook = useMutation({
    mutationFn: async ({ slotId, cook }: { slotId: string; cook: string | null }): Promise<void> => {
      if (cook) await api.assignCook(week, slotId, cook);
      else await api.unassignCook(week, slotId);
    },
    onMutate: async ({ slotId, cook }) => {
      await queryClient.cancelQueries({ queryKey: key });
      const previous = queryClient.getQueryData<MealPlan>(key);
      queryClient.setQueryData<MealPlan>(key, (old) => {
        if (!old) return old;
        const cooks = { ...old.cooks };
        if (cook) cooks[slotId] = cook;
        else delete cooks[slotId];
        return { ...old, cooks };
      });
      return { previous };
    },
    onError: (_e, _v, ctx) => ctx?.previous && queryClient.setQueryData(key, ctx.previous),
    onSettled: () => queryClient.invalidateQueries({ queryKey: key }),
  });

  const loading = plan.isLoading || recipes.isLoading || layout.isLoading;
  const error = plan.error ?? recipes.error ?? layout.error;
  const mutationError = save.error ?? setCook.error;
  const slots = plan.data?.slots;
  const cooks = plan.data?.cooks ?? {};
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
      {mutationError && <ErrorNote error={mutationError} />}

      {ready && (
        <>
          <div className="toolbar week-status">
            <p className="muted">{plannedText(filled, layout.data!.meals.length)}</p>
            <Link to="/meals/layout" className="btn btn-small btn-ghost">
              Customize meals
            </Link>
          </div>

          <div className="segmented" role="group" aria-label="What tapping a meal does">
            <button className={mode === 'recipes' ? 'active' : ''} aria-pressed={mode === 'recipes'} onClick={() => setMode('recipes')}>
              Recipes
            </button>
            <button className={mode === 'cooks' ? 'active' : ''} aria-pressed={mode === 'cooks'} onClick={() => setMode('cooks')}>
              Who’s cooking
            </button>
          </div>

          {mode === 'cooks' && (
            <div className="assign-summary">
              <p className="hint">Tap a name to say who’s making each meal or part this week.</p>
              <div className="tally">
                {members.map((m) => (
                  <span key={m.id} className="pill" style={{ color: color(m.id) }}>
                    {name(m.id)}: {Object.values(cooks).filter((c) => c === m.id).length}
                  </span>
                ))}
              </div>
            </div>
          )}

          <ul className="list">
            {layout.data!.meals.map((core) => {
              const [coreSlot, ...componentSlots] = mealSlots({ meals: [core] });
              const partsPlanned = componentSlots.some((s) => slots[s.id]);
              const row = (slot: MealSlotInfo) => ({
                slot,
                mode,
                recipe: slots[slot.id] ? recipeById.get(slots[slot.id]!) : undefined,
                scale: plan.data!.scale[slot.id] ?? 1,
                cook: cooks[slot.id] ?? null,
                onOpen: () => setPicking(slot),
                onCook: (cook: string | null) => setCook.mutate({ slotId: slot.id, cook }),
              });
              return (
                <li key={core.id} className="meal-group">
                  <SlotRow
                    {...row(coreSlot)}
                    // A split meal can be planned through its parts alone.
                    emptyText={componentSlots.length > 0 ? 'Whole meal (optional)' : undefined}
                    planned={partsPlanned}
                  />
                  {componentSlots.length > 0 && (
                    <ul className="meal-components" aria-label={`${core.name} components`}>
                      {componentSlots.map((slot) => (
                        <SlotRow key={slot.id} {...row(slot)} />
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
  mode,
  recipe,
  scale,
  cook,
  emptyText = 'Not planned',
  planned = false,
  onOpen,
  onCook,
}: {
  slot: MealSlotInfo;
  mode: Mode;
  recipe: Recipe | undefined;
  scale: number;
  /** Member making it this week, if anyone has said. */
  cook: string | null;
  /** Shown when no recipe is picked. */
  emptyText?: string;
  /** Counts as planned without its own recipe (its components have some). */
  planned?: boolean;
  onOpen(): void;
  onCook(cook: string | null): void;
}) {
  const { members, name, color } = useMembers();
  const isComponent = slot.component !== null;
  const Item = isComponent ? 'li' : 'div';
  const details =
    recipe &&
    `${recipe.ingredients.length} ingredient${recipe.ingredients.length === 1 ? '' : 's'}` +
      (scale !== 1 ? ` · ${formatScale(scale)} portion` : '');

  const content = (
    <>
      <span className="row-label">{slot.component?.name ?? slot.core.name}</span>
      <span className="slot-value">{recipe ? recipe.name : emptyText}</span>
      {/* While assigning, the filled name button already says who. */}
      {mode === 'recipes' && (cook || details) && (
        <span className="row-meta">
          {cook && (
            <span className="cook-name" style={{ color: color(cook) }}>
              {name(cook)}’s making it
            </span>
          )}
          {cook && details && ' · '}
          {details}
        </span>
      )}
    </>
  );

  return (
    <Item className={`slot-row${recipe || planned ? '' : ' unplanned'}${recipe ? '' : ' no-recipe'}${isComponent ? ' slot-component' : ''}`}>
      {isComponent ? (
        <span className="component-bullet" aria-hidden="true" />
      ) : (
        <span className="meal-icon" aria-hidden="true">
          {mealIcon(slot.core.id)}
        </span>
      )}

      {mode === 'recipes' ? (
        <>
          <button
            type="button"
            className="slot-main"
            onClick={onOpen}
            aria-label={`${slot.label}: ${recipe?.name ?? 'not planned'}${cook ? `, ${name(cook)} cooking` : ''}. Change`}
          >
            {content}
          </button>
          {recipe && (
            <Link to={`/meals/recipes/${recipe.id}`} className="btn btn-small btn-ghost">
              View
            </Link>
          )}
        </>
      ) : (
        <>
          <div className="slot-main">{content}</div>
          <div className="row-actions" role="group" aria-label={`Who’s making ${slot.label}?`}>
            {members.map((m) => {
              const active = cook === m.id;
              return (
                <button
                  key={m.id}
                  type="button"
                  className={`who-btn${active ? ' who-btn-filled' : ''}`}
                  style={{ borderColor: color(m.id), color: active ? undefined : color(m.id), background: active ? color(m.id) : undefined }}
                  aria-pressed={active}
                  aria-label={active ? `${m.name} isn’t making ${slot.label}` : `${m.name} is making ${slot.label}`}
                  onClick={() => onCook(active ? null : m.id)}
                >
                  {name(m.id)}
                </button>
              );
            })}
          </div>
        </>
      )}
    </Item>
  );
}
