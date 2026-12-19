// Types shared by the frontend and the API.

import type { WeekStartDay } from './weeks';

export interface Member {
  id: string;
  name: string;
  email?: string;
}

// ---------- Chores ----------

export interface ChoreInput {
  name: string;
  /** Due once every N weeks (1 = weekly). */
  cadenceWeeks: number;
  /** Monday (YYYY-MM-DD) of the first week the chore is due. */
  startWeek: string;
}

export interface Chore extends ChoreInput {
  id: string;
  createdAt: string;
}

export interface Completion {
  choreId: string;
  /** Snapshot of the chore name, so history survives renames/deletes. */
  choreName: string;
  /** Monday (YYYY-MM-DD) of the week this completion counts for. */
  week: string;
  completedBy: string;
  completedAt: string;
}

/** Who's going to do a chore in a given week (set before it's done). */
export interface ChoreAssignment {
  choreId: string;
  /** Monday (YYYY-MM-DD) key of the week. */
  week: string;
  assignedTo: string;
  assignedBy: string;
  assignedAt: string;
}

export interface ChoreWeekEntry {
  chore: Chore;
  completion: Completion | null;
  assignment: ChoreAssignment | null;
  /** Most recent completion from an earlier week. */
  last: Completion | null;
}

export interface ChoreWeek {
  week: string;
  due: ChoreWeekEntry[];
  upcoming: { chore: Chore; nextWeek: string }[];
}

// ---------- Meals ----------

/** Units offered for ingredients: how you actually buy things. */
export const UNITS = ['each', 'can', 'package', 'lb'] as const;
/** Older units, still accepted so recipes saved with them keep working. */
export const LEGACY_UNITS = ['g', 'kg', 'oz', 'ml', 'L', 'tsp', 'tbsp', 'cup', 'fl oz', 'clove', 'bunch', 'slice', 'pinch'] as const;
export type Unit = (typeof UNITS)[number] | (typeof LEGACY_UNITS)[number];
export const ALL_UNITS: readonly Unit[] = [...UNITS, ...LEGACY_UNITS];
/** Display label in the unit picker, where it differs from the stored value. */
export const UNIT_LABELS: Partial<Record<Unit, string>> = { lb: 'lbs' };

export interface Ingredient {
  name: string;
  quantity: number;
  unit: Unit;
}

/** Optional recipe tag: a whole meal, or one part of a meal (a protein, a side…). */
export const RECIPE_KINDS = [
  { id: 'core', label: 'Core meal', plural: 'Core meals' },
  { id: 'component', label: 'Component', plural: 'Components' },
] as const;
export type RecipeKind = (typeof RECIPE_KINDS)[number]['id'];

export interface RecipeInput {
  name: string;
  ingredients: Ingredient[];
  notes: string;
  kind: RecipeKind | null;
}

export interface Recipe extends RecipeInput {
  id: string;
  createdAt: string;
  updatedAt: string;
}

/** One part of a core meal, like Protein or Veggie, with its own recipe each week. */
export interface MealComponent {
  id: string;
  name: string;
}

/** A meal you plan each week (Breakfast, Dinner…), optionally split into components. */
export interface CoreMeal {
  id: string;
  name: string;
  components: MealComponent[];
}

/** The household's list of core meals, shared by every week. */
export interface MealLayout {
  meals: CoreMeal[];
}

/** What the client sends to save a layout: new entries have no id yet. */
export interface MealLayoutInput {
  meals: { id?: string; name: string; components: { id?: string; name: string }[] }[];
}

export const MAX_CORE_MEALS = 12;
export const MAX_COMPONENTS = 8;
export const MEAL_NAME_MAX = 40;

/** Recipe id per slot. Slots are core meals and components, keyed by their id. */
export type MealSlots = Record<string, string | null>;

/** Portion multiplier per slot (1 = the recipe as written). */
export type MealScale = Record<string, number>;
export const SCALE_MIN = 0.5;
export const SCALE_MAX = 5;
export const SCALE_STEP = 0.5;

/** Who's making each core meal or component this week: slot id → member id. */
export type MealCooks = Record<string, string>;

/** One person signed up to make one core meal or component in one week. */
export interface MealCook {
  /** Monday (YYYY-MM-DD) key of the week. */
  week: string;
  slotId: string;
  cook: string;
  assignedBy: string;
  assignedAt: string;
}

export interface MealPlan {
  week: string;
  slots: MealSlots;
  scale: MealScale;
  /** Only slots someone has signed up for; saved separately from the recipes. */
  cooks: MealCooks;
  updatedAt: string | null;
  updatedBy: string | null;
}

// ---------- Grocery (per week) ----------

/** An à la carte item (shampoo, paper towels…) added to one week's list. */
export interface ExtraItemInput {
  name: string;
  quantity: number;
  unit: Unit;
}

export interface ExtraItem extends ExtraItemInput {
  id: string;
  week: string;
  addedBy: string;
  addedAt: string;
}

/** Shopping state of one grocery line, shared by both phones. */
export type GroceryMark = 'checked' | 'removed';

export interface GroceryWeek {
  week: string;
  extras: ExtraItem[];
  /** Keyed by grocery item key (see groceryKey). */
  marks: Record<string, GroceryMark>;
  /** À la carte items from recent weeks that aren't on this week's list, for quick re-adding. */
  recent: ExtraItemInput[];
}

// ---------- To-Do ----------

export const REMINDER_OPTIONS = [
  { minutes: 0, label: 'At due time' },
  { minutes: 15, label: '15 min before' },
  { minutes: 60, label: '1 hour before' },
  { minutes: 1440, label: '1 day before' },
  { minutes: 2880, label: '2 days before' },
  { minutes: 10080, label: '1 week before' },
] as const;

export interface TodoInput {
  title: string;
  notes: string;
  /** ISO timestamp (UTC) or null for no due date. */
  dueAt: string | null;
  /** Empty = unassigned (reminders go to everyone). */
  assignees: string[];
  /** Minutes before dueAt to send a reminder. */
  reminders: number[];
}

export interface Todo extends TodoInput {
  id: string;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
  completedBy: string | null;
}

// ---------- Fun ----------

export const FUN_CATEGORIES = [
  { id: 'date', label: 'Date night', icon: '🍷' },
  { id: 'food', label: 'Food', icon: '🍜' },
  { id: 'activity', label: 'Activity', icon: '🎳' },
  { id: 'trip', label: 'Trip', icon: '✈️' },
  { id: 'home', label: 'At home', icon: '🛋️' },
  { id: 'other', label: 'Other', icon: '✨' },
] as const;
export type FunCategory = (typeof FUN_CATEGORIES)[number]['id'];

export interface FunIdeaInput {
  title: string;
  category: FunCategory;
  notes: string;
}

export interface FunIdea extends FunIdeaInput {
  id: string;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  /** Local date (YYYY-MM-DD) you did it together, or null if still an idea. */
  doneOn: string | null;
  doneBy: string | null;
}

// ---------- Dates ----------

export const DATE_KINDS = [
  { id: 'birthday', label: 'Birthday', icon: '🎂' },
  { id: 'anniversary', label: 'Anniversary', icon: '💞' },
  { id: 'holiday', label: 'Holiday', icon: '🎉' },
  { id: 'trip', label: 'Trip', icon: '✈️' },
  { id: 'event', label: 'Event', icon: '📅' },
] as const;
export type DateKind = (typeof DATE_KINDS)[number]['id'];

export interface ImportantDateInput {
  title: string;
  /** YYYY-MM-DD. For yearly dates, the original date (its year counts the years). */
  date: string;
  yearly: boolean;
  kind: DateKind;
  notes: string;
}

export interface ImportantDate extends ImportantDateInput {
  id: string;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

// ---------- Household settings ----------

export interface HouseholdSettings {
  /** Weekday chores and meal plans start on (0 = Sunday … 6 = Saturday). */
  weekStartDay: WeekStartDay;
}

// ---------- Home ----------

export interface Summary {
  choresDue: number;
  choresLeft: number;
  /** Core meals with something planned this week, out of mealsTotal. */
  mealsPlanned: number;
  mealsTotal: number;
  todosOpen: number;
  todosOverdue: number;
  funIdeas: number;
  /** The soonest upcoming date, when the request says what day it is. */
  nextDate: { title: string; icon: string; daysUntil: number } | null;
}
