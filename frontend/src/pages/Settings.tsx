import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import type { HouseholdSettings } from '../../../shared/types';
import { WEEKDAY_NAMES, type WeekStartDay } from '../../../shared/weeks';
import { api } from '../api';
import { useSession } from '../App';
import { ErrorNote, PageHeader } from '../components/ui';
import { rememberSettings, useWeeks } from '../hooks';
import { currentSubscription, disablePush, enablePush, isStandalone, pushSupport } from '../push';

/** Monday first, the way most calendars list them. */
const WEEKDAY_ORDER: WeekStartDay[] = [1, 2, 3, 4, 5, 6, 0];

export function Settings() {
  const { user, auth, signOut } = useSession();

  return (
    <main className="page">
      <PageHeader title="Settings" />

      <section className="card">
        <h2 className="card-title">Account</h2>
        <p>
          Signed in as <strong>{user.name}</strong>
          {user.email && <span className="muted"> · {user.email}</span>}
        </p>
        {auth.config.mode === 'local' && (
          <p className="hint">Local dev mode — data is saved in api/.local-data.json.</p>
        )}
        <button className="btn btn-danger-outline" onClick={signOut}>
          Sign out
        </button>
      </section>

      <WeekSettings />

      <NotificationSettings />

      {!isStandalone() && (
        <section className="card">
          <h2 className="card-title">Put it on your Home Screen</h2>
          <ol className="steps">
            <li>Open this page in Safari.</li>
            <li>
              Tap the <strong>Share</strong> button.
            </li>
            <li>
              Choose <strong>Add to Home Screen</strong>.
            </li>
          </ol>
          <p className="hint">It then opens full-screen like a normal app, and can send reminders.</p>
        </section>
      )}
    </main>
  );
}

function WeekSettings() {
  const queryClient = useQueryClient();
  const weeks = useWeeks();

  const save = useMutation({
    mutationFn: (weekStartDay: WeekStartDay) => api.saveSettings({ weekStartDay }),
    onMutate: async (weekStartDay) => {
      await queryClient.cancelQueries({ queryKey: ['settings'] });
      const previous = queryClient.getQueryData<HouseholdSettings>(['settings']);
      queryClient.setQueryData<HouseholdSettings>(['settings'], { ...previous, weekStartDay });
      return { previous };
    },
    onError: (_e, _v, ctx) => ctx?.previous && queryClient.setQueryData(['settings'], ctx.previous),
    onSuccess: (saved) => {
      rememberSettings(saved);
      queryClient.setQueryData(['settings'], saved);
    },
  });

  return (
    <section className="card">
      <h2 className="card-title">Weeks</h2>
      <label className="field">
        <span>Week starts on</span>
        <select value={weeks.startDay} onChange={(e) => save.mutate(Number(e.target.value) as WeekStartDay)}>
          {WEEKDAY_ORDER.map((day) => (
            <option key={day} value={day}>
              {WEEKDAY_NAMES[day]}
            </option>
          ))}
        </select>
      </label>
      <p className="hint">
        Used for chores and meal plans, for both of you. This week is <strong>{weeks.range(weeks.current)}</strong>.
      </p>
      {save.error && <ErrorNote error={save.error} />}
    </section>
  );
}

function NotificationSettings() {
  const support = pushSupport();
  const key = useQuery({ queryKey: ['pushKey'], queryFn: api.pushKey, enabled: support === 'supported' });
  const [subscribed, setSubscribed] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    if (support === 'supported') currentSubscription().then((s) => setSubscribed(!!s));
  }, [support]);

  async function run(action: () => Promise<string | void>) {
    setBusy(true);
    setMessage(null);
    try {
      const result = await action();
      if (result) setMessage(result);
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'That didn’t work.');
    } finally {
      setBusy(false);
    }
  }

  let body;
  if (support === 'needs-install') {
    body = <p>Add the app to your Home Screen first (see below) — iPhones only allow reminders from installed apps.</p>;
  } else if (support === 'unsupported') {
    body = <p>This browser can’t receive notifications.</p>;
  } else if (key.data && !key.data.publicKey) {
    body = <p className="muted">Reminders aren’t set up on the server yet (run the VAPID setup step).</p>;
  } else if (subscribed) {
    body = (
      <>
        <p>✅ Reminders are on for this device.</p>
        <div className="row">
          <button
            className="btn"
            disabled={busy}
            onClick={() =>
              run(async () => {
                const { sent } = await api.testPush();
                return sent ? 'Test sent — it should appear in a few seconds.' : 'No devices received it. Try turning reminders off and on.';
              })
            }
          >
            Send a test
          </button>
          <button
            className="btn btn-ghost"
            disabled={busy}
            onClick={() =>
              run(async () => {
                await disablePush();
                setSubscribed(false);
              })
            }
          >
            Turn off
          </button>
        </div>
      </>
    );
  } else {
    body = (
      <>
        <p>Get to-do reminders on this device.</p>
        <button
          className="btn btn-primary"
          disabled={busy || !key.data?.publicKey}
          onClick={() =>
            run(async () => {
              await enablePush(key.data!.publicKey!);
              setSubscribed(true);
              return 'Reminders are on.';
            })
          }
        >
          Turn on reminders
        </button>
      </>
    );
  }

  return (
    <section className="card">
      <h2 className="card-title">Notifications</h2>
      {body}
      {message && <p className="hint">{message}</p>}
    </section>
  );
}
