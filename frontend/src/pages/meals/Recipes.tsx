import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router';
import { filterRecipes } from '../../../../shared/meals';
import type { RecipeKind } from '../../../../shared/types';
import { api } from '../../api';
import { Empty, ErrorNote, Loading } from '../../components/ui';
import { KindChips, recipeKindLabel } from './RecipePicker';

export function RecipeList() {
  const query = useQuery({ queryKey: ['recipes'], queryFn: api.recipes });
  const [search, setSearch] = useState('');
  const [kind, setKind] = useState<RecipeKind | null>(null);
  const recipes = filterRecipes(query.data ?? [], kind, search);

  return (
    <>
      <div className="toolbar">
        <input
          type="search"
          className="search"
          placeholder="Search recipes or ingredients"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <Link to="/meals/recipes/new" className="btn btn-primary">
          + New
        </Link>
      </div>
      {query.data && query.data.length > 0 && <KindChips value={kind} onChange={setKind} />}
      {query.isLoading && <Loading />}
      {query.error && <ErrorNote error={query.error} onRetry={() => query.refetch()} />}
      {query.data?.length === 0 && (
        <Empty icon="📖" title="No recipes yet">
          <p>Add a recipe with its ingredients and amounts.</p>
        </Empty>
      )}
      {query.data && query.data.length > 0 && recipes.length === 0 && (
        <p className="hint center">{kind && !search.trim() ? `No recipes tagged “${recipeKindLabel(kind)}” yet.` : 'No matches.'}</p>
      )}
      <ul className="list">
        {recipes.map((r) => {
          const tag = recipeKindLabel(r.kind);
          return (
            <li key={r.id}>
              <Link to={`/meals/recipes/${r.id}`} className="row-item row-button">
                <div className="row-main">
                  <span className="row-title">{r.name}</span>
                  <span className="row-meta">
                    {r.ingredients.length} ingredient{r.ingredients.length === 1 ? '' : 's'}
                  </span>
                </div>
                {tag && <span className={`pill kind-pill kind-${r.kind}`}>{tag}</span>}
                <span className="chevron" aria-hidden="true">
                  ›
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
    </>
  );
}
