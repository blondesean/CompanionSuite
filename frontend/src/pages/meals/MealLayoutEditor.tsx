import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { MAX_COMPONENTS, MAX_CORE_MEALS, MEAL_NAME_MAX, type MealLayout, type MealLayoutInput } from '../../../../shared/types';
import { api } from '../../api';
import { ErrorNote, Loading, PageHeader } from '../../components/ui';
import { useMealLayout } from '../../hooks';
import { mealIcon } from './Meals';

// Rows being edited. `id` is missing for rows added here; the server assigns one on save.
interface DraftComponent {
  key: number;
  id?: string;
  name: string;
}
interface DraftMeal extends DraftComponent {
  components: DraftComponent[];
}

let nextKey = 1;
const toDraft = (layout: MealLayout): DraftMeal[] =>
  layout.meals.map((m) => ({
    key: nextKey++,
    id: m.id,
    name: m.name,
    components: m.components.map((c) => ({ key: nextKey++, id: c.id, name: c.name })),
  }));

function move<T>(items: T[], index: number, delta: number): T[] {
  const target = index + delta;
  if (target < 0 || target >= items.length) return items;
  const next = [...items];
  [next[index], next[target]] = [next[target], next[index]];
  return next;
}

export function MealLayoutEditor() {
  const layout = useMealLayout();
  return (
    <main className="page module-meals">
      <PageHeader title="Customize meals" back="/meals" />
      {layout.isLoading && <Loading />}
      {layout.error && <ErrorNote error={layout.error} onRetry={() => layout.refetch()} />}
      {layout.data && <LayoutForm layout={layout.data} />}
    </main>
  );
}

function LayoutForm({ layout }: { layout: MealLayout }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [meals, setMeals] = useState<DraftMeal[]>(() => toDraft(layout));
  const [formError, setFormError] = useState<string | null>(null);
  const focusKey = useRef<number | null>(null);

  useEffect(() => {
    if (focusKey.current === null) return;
    document.querySelector<HTMLInputElement>(`[data-key="${focusKey.current}"]`)?.focus();
    focusKey.current = null;
  }, [meals]);

  const save = useMutation({
    mutationFn: (input: MealLayoutInput) => api.saveMealLayout(input),
    onSuccess: (saved) => {
      queryClient.setQueryData(['mealLayout'], saved);
      queryClient.invalidateQueries({ queryKey: ['meals'] });
      queryClient.invalidateQueries({ queryKey: ['summary'] });
      navigate('/meals');
    },
  });

  const updateMeal = (key: number, patch: (m: DraftMeal) => DraftMeal) =>
    setMeals((ms) => ms.map((m) => (m.key === key ? patch(m) : m)));

  function addMeal() {
    const meal: DraftMeal = { key: nextKey++, name: '', components: [] };
    focusKey.current = meal.key;
    setMeals((ms) => [...ms, meal]);
  }

  function addComponent(mealKey: number) {
    const component: DraftComponent = { key: nextKey++, name: '' };
    focusKey.current = component.key;
    updateMeal(mealKey, (m) => ({ ...m, components: [...m.components, component] }));
  }

  function removeMeal(meal: DraftMeal) {
    const label = meal.name.trim() || 'this meal';
    if (meal.id && !confirm(`Remove “${label}”? It comes off every week’s plan and grocery list, past weeks included.`)) return;
    setMeals((ms) => ms.filter((m) => m.key !== meal.key));
  }

  function removeComponent(meal: DraftMeal, component: DraftComponent) {
    const label = component.name.trim() || 'this component';
    if (component.id && !confirm(`Remove “${label}” from ${meal.name || 'this meal'}? It comes off every week’s plan, past weeks included.`)) {
      return;
    }
    updateMeal(meal.key, (m) => ({ ...m, components: m.components.filter((c) => c.key !== component.key) }));
  }

  function submit() {
    setFormError(null);
    if (meals.length === 0) return setFormError('Keep at least one core meal.');
    if (meals.some((m) => !m.name.trim())) return setFormError('Every core meal needs a name.');
    if (meals.some((m) => m.components.some((c) => !c.name.trim()))) return setFormError('Every component needs a name.');
    save.mutate({
      meals: meals.map((m) => ({
        id: m.id,
        name: m.name.trim(),
        components: m.components.map((c) => ({ id: c.id, name: c.name.trim() })),
      })),
    });
  }

  return (
    <div className="stack">
      <p className="hint">
        Core meals are what you plan each week. Split one into components, like Protein, Carb and Veggie, to pick a
        recipe for each part. You can still pick a whole recipe for the meal too.
      </p>

      <ul className="list">
        {meals.map((meal, i) => (
          <li key={meal.key} className="card layout-meal">
            <div className="layout-row">
              <span className="meal-icon" aria-hidden="true">
                {mealIcon(meal.id)}
              </span>
              <input
                value={meal.name}
                data-key={meal.key}
                maxLength={MEAL_NAME_MAX}
                placeholder="e.g. Dinner"
                aria-label="Core meal name"
                onChange={(e) => updateMeal(meal.key, (m) => ({ ...m, name: e.target.value }))}
              />
              <RowButtons
                label={meal.name || 'meal'}
                first={i === 0}
                last={i === meals.length - 1}
                onMove={(delta) => setMeals((ms) => move(ms, i, delta))}
                onRemove={() => removeMeal(meal)}
              />
            </div>

            {meal.components.length > 0 && (
              <ul className="layout-components" aria-label={`${meal.name || 'Meal'} components`}>
                {meal.components.map((component, j) => (
                  <li key={component.key} className="layout-row">
                    <span className="component-bullet" aria-hidden="true" />
                    <input
                      value={component.name}
                      data-key={component.key}
                      maxLength={MEAL_NAME_MAX}
                      placeholder="e.g. Protein"
                      aria-label={`Component of ${meal.name || 'this meal'}`}
                      onChange={(e) =>
                        updateMeal(meal.key, (m) => ({
                          ...m,
                          components: m.components.map((c) => (c.key === component.key ? { ...c, name: e.target.value } : c)),
                        }))
                      }
                    />
                    <RowButtons
                      label={component.name || 'component'}
                      first={j === 0}
                      last={j === meal.components.length - 1}
                      onMove={(delta) => updateMeal(meal.key, (m) => ({ ...m, components: move(m.components, j, delta) }))}
                      onRemove={() => removeComponent(meal, component)}
                    />
                  </li>
                ))}
              </ul>
            )}

            {meal.components.length < MAX_COMPONENTS && (
              <button type="button" className="btn btn-small btn-ghost" onClick={() => addComponent(meal.key)}>
                + Add component
              </button>
            )}
          </li>
        ))}
      </ul>

      {meals.length < MAX_CORE_MEALS && (
        <button type="button" className="btn btn-block" onClick={addMeal}>
          + Add core meal
        </button>
      )}

      {formError && <p className="form-error">{formError}</p>}
      {save.error && <ErrorNote error={save.error} />}
      <button type="button" className="btn btn-primary btn-block" disabled={save.isPending} onClick={submit}>
        {save.isPending ? 'Saving…' : 'Save'}
      </button>
    </div>
  );
}

function RowButtons({
  label,
  first,
  last,
  onMove,
  onRemove,
}: {
  label: string;
  first: boolean;
  last: boolean;
  onMove(delta: number): void;
  onRemove(): void;
}) {
  return (
    <span className="layout-buttons">
      <button type="button" className="icon-btn icon-btn-small" disabled={first} aria-label={`Move ${label} up`} onClick={() => onMove(-1)}>
        ↑
      </button>
      <button type="button" className="icon-btn icon-btn-small" disabled={last} aria-label={`Move ${label} down`} onClick={() => onMove(1)}>
        ↓
      </button>
      <button type="button" className="icon-btn icon-btn-small" aria-label={`Remove ${label}`} onClick={onRemove}>
        ✕
      </button>
    </span>
  );
}
