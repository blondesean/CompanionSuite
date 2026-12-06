import { useState } from 'react';
import { Link } from 'react-router';
import { filterRecipes, type MealSlotInfo } from '../../../../shared/meals';
import { RECIPE_KINDS, type Recipe, type RecipeKind } from '../../../../shared/types';
import { Sheet } from '../../components/ui';

export const recipeKindLabel = (kind: RecipeKind | null) => RECIPE_KINDS.find((k) => k.id === kind)?.label ?? null;

/** Filter chips: All, Core meals, Components. */
export function KindChips({ value, onChange }: { value: RecipeKind | null; onChange(kind: RecipeKind | null): void }) {
  return (
    <div className="chips" role="group" aria-label="Filter by recipe type">
      <button type="button" className={`chip${value === null ? ' active' : ''}`} aria-pressed={value === null} onClick={() => onChange(null)}>
        All
      </button>
      {RECIPE_KINDS.map((k) => (
        <button
          key={k.id}
          type="button"
          className={`chip${value === k.id ? ' active' : ''}`}
          aria-pressed={value === k.id}
          onClick={() => onChange(k.id)}
        >
          {k.plural}
        </button>
      ))}
    </div>
  );
}

/**
 * Bottom sheet for choosing a slot's recipe. It starts filtered to the type
 * that suits the slot (core meals for a meal, components for a component),
 * unless no recipe has that tag yet; "All" shows everything.
 */
export function RecipePicker({
  slot,
  recipes,
  selectedId,
  onPick,
  onClose,
}: {
  slot: MealSlotInfo;
  recipes: Recipe[];
  selectedId: string | null;
  onPick(recipeId: string | null): void;
  onClose(): void;
}) {
  const [kind, setKind] = useState<RecipeKind | null>(() => (recipes.some((r) => r.kind === slot.kind) ? slot.kind : null));
  const [search, setSearch] = useState('');
  const shown = filterRecipes(recipes, kind, search);

  return (
    <Sheet open title={slot.label} onClose={onClose}>
      <div className="stack picker">
        {recipes.length === 0 ? (
          <div className="empty">
            <p>No recipes yet.</p>
            <Link to="/meals/recipes/new" className="btn btn-primary">
              Add a recipe
            </Link>
          </div>
        ) : (
          <>
            <input
              type="search"
              className="search-full"
              placeholder="Search recipes or ingredients"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            <KindChips value={kind} onChange={setKind} />
            {selectedId && (
              <button type="button" className="btn btn-ghost picker-clear" onClick={() => onPick(null)}>
                Clear: not planned
              </button>
            )}
            {shown.length === 0 && (
              <div className="center stack picker-empty">
                <p className="hint">
                  {kind && !search.trim()
                    ? `No recipes are tagged “${recipeKindLabel(kind)}” yet. Tag them in the recipe editor.`
                    : 'No matches.'}
                </p>
                {kind && (
                  <button type="button" className="btn btn-small" onClick={() => setKind(null)}>
                    Show all recipes
                  </button>
                )}
              </div>
            )}
            <ul className="list">
              {shown.map((r) => {
                const selected = r.id === selectedId;
                const tag = recipeKindLabel(r.kind);
                return (
                  <li key={r.id}>
                    <button
                      type="button"
                      className={`row-item row-button picker-row${selected ? ' selected' : ''}`}
                      aria-pressed={selected}
                      onClick={() => onPick(r.id)}
                    >
                      <span className="row-main">
                        <span className="row-title">{r.name}</span>
                        <span className="row-meta">
                          {tag && `${tag} · `}
                          {r.ingredients.length} ingredient{r.ingredients.length === 1 ? '' : 's'}
                        </span>
                      </span>
                      {selected && (
                        <span className="pick-check" aria-hidden="true">
                          ✓
                        </span>
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
          </>
        )}
      </div>
    </Sheet>
  );
}
