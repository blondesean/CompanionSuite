import type {
  Chore,
  ChoreAssignment,
  ChoreInput,
  ChoreWeek,
  Completion,
  ExtraItem,
  ExtraItemInput,
  FunIdea,
  FunIdeaInput,
  GroceryMark,
  GroceryWeek,
  HouseholdSettings,
  ImportantDate,
  ImportantDateInput,
  MealCook,
  MealLayout,
  MealLayoutInput,
  MealPlan,
  MealScale,
  MealSlots,
  Member,
  Recipe,
  RecipeInput,
  Summary,
  Todo,
  TodoInput,
} from '../../shared/types';
import type { AuthClient, User } from './auth';

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

let auth: AuthClient;
let onUnauthorized: () => void = () => {};

export function initApi(client: AuthClient, unauthorized: () => void): void {
  auth = client;
  onUnauthorized = unauthorized;
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const headers: Record<string, string> = await auth.authHeaders();
  if (body !== undefined) headers['content-type'] = 'application/json';

  const res = await fetch(auth.config.apiUrl + path, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (res.status === 401) {
    onUnauthorized();
    throw new ApiError(401, 'Please sign in again.');
  }
  const text = await res.text();
  const data = text ? JSON.parse(text) : undefined;
  if (!res.ok) throw new ApiError(res.status, data?.error ?? `Request failed (${res.status})`);
  return data as T;
}

const enc = encodeURIComponent;

export const api = {
  devMembers: async (): Promise<User[]> => (await fetch('/api/dev/members')).json(),
  members: () => request<Member[]>('GET', '/members'),
  summary: (week: string, today: string) => request<Summary>('GET', `/summary?week=${week}&today=${today}`),
  settings: () => request<HouseholdSettings>('GET', '/settings'),
  saveSettings: (settings: HouseholdSettings) => request<HouseholdSettings>('PUT', '/settings', settings),

  chores: () => request<Chore[]>('GET', '/chores'),
  createChore: (input: ChoreInput) => request<Chore>('POST', '/chores', input),
  updateChore: (id: string, input: ChoreInput) => request<Chore>('PUT', `/chores/${enc(id)}`, input),
  deleteChore: (id: string) => request<void>('DELETE', `/chores/${enc(id)}`),
  choreWeek: (week: string) => request<ChoreWeek>('GET', `/chores/week/${week}`),
  completeChore: (id: string, week: string, completedBy: string) =>
    request<Completion>('PUT', `/chores/${enc(id)}/completions/${week}`, { completedBy }),
  uncompleteChore: (id: string, week: string) => request<void>('DELETE', `/chores/${enc(id)}/completions/${week}`),
  assignChore: (id: string, week: string, assignedTo: string) =>
    request<ChoreAssignment>('PUT', `/chores/${enc(id)}/assignments/${week}`, { assignedTo }),
  unassignChore: (id: string, week: string) => request<void>('DELETE', `/chores/${enc(id)}/assignments/${week}`),
  completions: (from: string, to: string) => request<Completion[]>('GET', `/completions?from=${from}&to=${to}`),

  recipes: () => request<Recipe[]>('GET', '/recipes'),
  createRecipe: (input: RecipeInput) => request<Recipe>('POST', '/recipes', input),
  updateRecipe: (id: string, input: RecipeInput) => request<Recipe>('PUT', `/recipes/${enc(id)}`, input),
  deleteRecipe: (id: string) => request<void>('DELETE', `/recipes/${enc(id)}`),
  mealLayout: () => request<MealLayout>('GET', '/meal-layout'),
  saveMealLayout: (input: MealLayoutInput) => request<MealLayout>('PUT', '/meal-layout', input),
  mealPlan: (week: string) => request<MealPlan>('GET', `/meals/${week}`),
  saveMealPlan: (week: string, slots: MealSlots, scale?: MealScale) =>
    request<MealPlan>('PUT', `/meals/${week}`, { slots, scale }),
  assignCook: (week: string, slotId: string, cook: string) =>
    request<MealCook>('PUT', `/meals/${week}/cooks/${enc(slotId)}`, { cook }),
  unassignCook: (week: string, slotId: string) => request<void>('DELETE', `/meals/${week}/cooks/${enc(slotId)}`),

  groceryWeek: (week: string) => request<GroceryWeek>('GET', `/grocery/${week}`),
  addExtra: (week: string, input: ExtraItemInput) => request<ExtraItem>('POST', `/grocery/${week}/extras`, input),
  updateExtra: (week: string, id: string, input: ExtraItemInput) =>
    request<ExtraItem>('PUT', `/grocery/${week}/extras/${enc(id)}`, input),
  deleteExtra: (week: string, id: string) => request<void>('DELETE', `/grocery/${week}/extras/${enc(id)}`),
  markGrocery: (week: string, key: string, mark: GroceryMark | null) =>
    request<void>('PUT', `/grocery/${week}/marks`, { key, mark }),
  uncheckAll: (week: string) => request<void>('POST', `/grocery/${week}/uncheck-all`),

  dates: () => request<ImportantDate[]>('GET', '/dates'),
  createDate: (input: ImportantDateInput) => request<ImportantDate>('POST', '/dates', input),
  updateDate: (id: string, input: ImportantDateInput) => request<ImportantDate>('PUT', `/dates/${enc(id)}`, input),
  deleteDate: (id: string) => request<void>('DELETE', `/dates/${enc(id)}`),

  todos: () => request<Todo[]>('GET', '/todos'),
  todoHistory: () => request<Todo[]>('GET', '/todos/history'),
  createTodo: (input: TodoInput) => request<Todo>('POST', '/todos', input),
  updateTodo: (id: string, input: TodoInput) => request<Todo>('PUT', `/todos/${enc(id)}`, input),
  deleteTodo: (id: string) => request<void>('DELETE', `/todos/${enc(id)}`),
  completeTodo: (id: string) => request<Todo>('POST', `/todos/${enc(id)}/complete`),
  reopenTodo: (id: string, completedAt: string) =>
    request<Todo>('POST', `/todos/${enc(id)}/reopen`, { completedAt }),

  funIdeas: () => request<FunIdea[]>('GET', '/fun'),
  createFunIdea: (input: FunIdeaInput) => request<FunIdea>('POST', '/fun', input),
  updateFunIdea: (id: string, input: FunIdeaInput) => request<FunIdea>('PUT', `/fun/${enc(id)}`, input),
  deleteFunIdea: (id: string) => request<void>('DELETE', `/fun/${enc(id)}`),
  markFunDone: (id: string, doneOn: string) => request<FunIdea>('POST', `/fun/${enc(id)}/done`, { doneOn }),
  markFunUndone: (id: string) => request<FunIdea>('POST', `/fun/${enc(id)}/undone`),

  pushKey: () => request<{ publicKey: string | null }>('GET', '/push/key'),
  subscribePush: (subscription: PushSubscriptionJSON) =>
    request<void>('POST', '/push/subscriptions', { subscription }),
  unsubscribePush: (endpoint: string) => request<void>('POST', '/push/unsubscribe', { endpoint }),
  testPush: () => request<{ sent: number }>('POST', '/push/test'),
};
