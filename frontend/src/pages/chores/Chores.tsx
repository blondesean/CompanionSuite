import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, Outlet } from 'react-router';
import { cadenceLabel } from '../../../../shared/chores';
import type { ChoreWeek, ChoreWeekEntry } from '../../../../shared/types';
import { addWeeks, formatDay } from '../../../../shared/weeks';
import { api } from '../../api';
import { Empty, ErrorNote, Loading, MemberDot, PageHeader, Tabs, useMembers, WeekNav } from '../../components/ui';
import { useWeekParam, useWeeks } from '../../hooks';

/** "done": tap who did it. "assign": tap who's going to do it, without completing anything. */
type Mode = 'done' | 'assign';

export function ChoresLayout() {
  return (
    <main className="page module-chores">
      <PageHeader title="Chores" />
      <Tabs
        tabs={[
          { to: '/chores', label: 'This week', end: true },
          { to: '/chores/manage', label: 'Manage' },
          { to: '/chores/history', label: 'History' },
        ]}
      />
      <Outlet />
    </main>
  );
}

export function ChoreWeekView() {
  const [week, setWeek] = useWeekParam();
  const weeks = useWeeks();
  const { members, name, color } = useMembers();
  const [mode, setMode] = useState<Mode>('done');
  const queryClient = useQueryClient();
  const key = ['choreWeek', week];
  const query = useQuery({ queryKey: key, queryFn: () => api.choreWeek(week) });

  /** Applies a change to one chore in the cached week right away, for instant feedback. */
  async function patchEntry(choreId: string, patch: (entry: ChoreWeekEntry) => ChoreWeekEntry) {
    await queryClient.cancelQueries({ queryKey: key });
    const previous = queryClient.getQueryData<ChoreWeek>(key);
    queryClient.setQueryData<ChoreWeek>(key, (old) =>
      old && { ...old, due: old.due.map((e) => (e.chore.id === choreId ? patch(e) : e)) },
    );
    return { previous };
  }

  const setDone = useMutation({
    mutationFn: async ({ choreId, by }: { choreId: string; by: string | null }): Promise<void> => {
      if (by) await api.completeChore(choreId, week, by);
      else await api.uncompleteChore(choreId, week);
    },
    onMutate: ({ choreId, by }) =>
      patchEntry(choreId, (e) => ({
        ...e,
        completion: by
          ? { choreId, choreName: e.chore.name, week, completedBy: by, completedAt: new Date().toISOString() }
          : null,
      })),
    onError: (_err, _vars, ctx) => ctx?.previous && queryClient.setQueryData(key, ctx.previous),
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: key });
      queryClient.invalidateQueries({ queryKey: ['summary'] });
      queryClient.invalidateQueries({ queryKey: ['completions'] });
    },
  });

  const setAssignee = useMutation({
    mutationFn: async ({ choreId, to }: { choreId: string; to: string | null }): Promise<void> => {
      if (to) await api.assignChore(choreId, week, to);
      else await api.unassignChore(choreId, week);
    },
    onMutate: ({ choreId, to }) =>
      patchEntry(choreId, (e) => ({
        ...e,
        assignment: to
          ? { choreId, week, assignedTo: to, assignedBy: '', assignedAt: new Date().toISOString() }
          : null,
      })),
    onError: (_err, _vars, ctx) => ctx?.previous && queryClient.setQueryData(key, ctx.previous),
    onSettled: () => queryClient.invalidateQueries({ queryKey: key }),
  });

  const data = query.data;
  const doneCount = data?.due.filter((e) => e.completion).length ?? 0;
  const unassigned = data?.due.filter((e) => !e.assignment && !e.completion).length ?? 0;
  const mutationError = setDone.error ?? setAssignee.error;

  return (
    <>
      <WeekNav week={week} onChange={setWeek} />
      {query.isLoading && <Loading />}
      {query.error && <ErrorNote error={query.error} onRetry={() => query.refetch()} />}
      {mutationError && <ErrorNote error={mutationError} />}

      {data && data.due.length === 0 && data.upcoming.length === 0 && (
        <Empty icon="🧽" title="No chores yet">
          <p>Add the chores you share and they’ll show up here every week.</p>
          <Link to="/chores/manage" className="btn btn-primary">
            Add chores
          </Link>
        </Empty>
      )}

      {data && data.due.length > 0 && (
        <>
          <div className="segmented" role="group" aria-label="What tapping a name does">
            <button className={mode === 'done' ? 'active' : ''} aria-pressed={mode === 'done'} onClick={() => setMode('done')}>
              Mark done
            </button>
            <button
              className={mode === 'assign' ? 'active' : ''}
              aria-pressed={mode === 'assign'}
              onClick={() => setMode('assign')}
            >
              Assign
            </button>
          </div>

          {mode === 'done' ? (
            <div className="progress" aria-label={`${doneCount} of ${data.due.length} done`}>
              <div className="progress-text">
                <strong>
                  {doneCount} of {data.due.length}
                </strong>{' '}
                done {doneCount === data.due.length && '🎉'}
              </div>
              <div className="progress-bar">
                <div style={{ width: `${(doneCount / data.due.length) * 100}%` }} />
              </div>
            </div>
          ) : (
            <div className="assign-summary">
              <p className="hint">Tap a name to say who’s doing each chore. Nothing gets marked done.</p>
              <div className="tally">
                {members.map((m) => (
                  <span key={m.id} className="pill" style={{ color: color(m.id) }}>
                    {name(m.id)}: {data.due.filter((e) => e.assignment?.assignedTo === m.id).length}
                  </span>
                ))}
                {unassigned > 0 && <span className="pill">{unassigned} not assigned</span>}
              </div>
            </div>
          )}

          <ul className="list">
            {data.due.map((entry) => (
              <ChoreRow
                key={entry.chore.id}
                entry={entry}
                mode={mode}
                onDone={(by) => setDone.mutate({ choreId: entry.chore.id, by })}
                onUndo={() => setDone.mutate({ choreId: entry.chore.id, by: null })}
                onAssign={(to) => setAssignee.mutate({ choreId: entry.chore.id, to })}
              />
            ))}
          </ul>
        </>
      )}

      {data && data.due.length === 0 && data.upcoming.length > 0 && (
        <p className="hint center">Nothing due {weeks.range(week)}.</p>
      )}

      {data && data.upcoming.length > 0 && (
        <section>
          <h2 className="section-title">Not due this week</h2>
          <ul className="list list-quiet">
            {data.upcoming.map(({ chore, nextWeek }) => (
              <li key={chore.id} className="row-item">
                <div className="row-main">
                  <span className="row-title">{chore.name}</span>
                  <span className="row-meta">
                    Next: week of {formatDay(weeks.firstDay(nextWeek))} · {cadenceLabel(chore.cadenceWeeks)}
                  </span>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

function ChoreRow({
  entry,
  mode,
  onDone,
  onUndo,
  onAssign,
}: {
  entry: ChoreWeekEntry;
  mode: Mode;
  onDone(by: string): void;
  onUndo(): void;
  onAssign(to: string | null): void;
}) {
  const { members, name, color } = useMembers();
  const weeks = useWeeks();
  const { chore, completion, assignment, last } = entry;
  const assignee = assignment?.assignedTo ?? null;
  const lastWhen = last && (last.week === addWeeks(weeks.current, -1) ? 'last week' : `the week of ${formatDay(weeks.firstDay(last.week))}`);
  const lastText = last ? `Last done by ${name(last.completedBy)} ${lastWhen}` : 'First time';
  const cadence = chore.cadenceWeeks > 1 ? ` · ${cadenceLabel(chore.cadenceWeeks)}` : '';

  if (completion) {
    return (
      <li className="row-item chore-row done">
        <span className="check checked" aria-hidden="true">
          ✓
        </span>
        <div className="row-main">
          <span className="row-title">{chore.name}</span>
          <span className="row-meta">Done by {name(completion.completedBy)}</span>
        </div>
        <div className="row-actions">
          <MemberDot member={members.find((m) => m.id === completion.completedBy)} color={color(completion.completedBy)} />
          {mode === 'done' && (
            <button className="btn btn-small btn-ghost" onClick={onUndo}>
              Undo
            </button>
          )}
        </div>
      </li>
    );
  }

  // The details get their own full-width line under the name and buttons, so
  // "last done by" never gets cut off on a phone.
  if (mode === 'assign') {
    return (
      <li className="row-item chore-row chore-row-split">
        {assignee ? (
          <MemberDot member={members.find((m) => m.id === assignee)} color={color(assignee)} />
        ) : (
          <span className="assign-empty" aria-hidden="true" />
        )}
        <div className="row-main">
          <span className="row-title">{chore.name}</span>
        </div>
        <div className="row-actions" aria-label="Who’s doing it?">
          {members.map((m) => {
            const active = assignee === m.id;
            return (
              <button
                key={m.id}
                className={`who-btn${active ? ' who-btn-filled' : ''}`}
                style={{ borderColor: color(m.id), color: active ? undefined : color(m.id), background: active ? color(m.id) : undefined }}
                aria-pressed={active}
                aria-label={active ? `Unassign ${m.name}` : `Assign to ${m.name}`}
                onClick={() => onAssign(active ? null : m.id)}
              >
                {name(m.id)}
              </button>
            );
          })}
        </div>
        <span className="chore-details">
          {assignee ? `${name(assignee)}’s doing it` : 'Not assigned'} · {lastText}
          {cadence}
        </span>
      </li>
    );
  }

  return (
    <li className="row-item chore-row chore-row-split">
      <span className="check" aria-hidden="true" />
      <div className="row-main">
        <span className="row-title">{chore.name}</span>
      </div>
      <div className="row-actions" aria-label="Who did it?">
        {members.map((m) => {
          const assigned = assignee === m.id;
          return (
            <button
              key={m.id}
              className={`who-btn${assigned ? ' who-btn-filled' : ''}`}
              style={{ borderColor: color(m.id), color: assigned ? undefined : color(m.id), background: assigned ? color(m.id) : undefined }}
              onClick={() => onDone(m.id)}
              aria-label={`${m.name} did it`}
            >
              {name(m.id)}
            </button>
          );
        })}
      </div>
      <span className="chore-details">
        {assignee ? `${name(assignee)}’s turn · ${lastText}` : lastText}
        {cadence}
      </span>
    </li>
  );
}
