/**
 * Microsoft To Do Graph API service.
 *
 * Delegated (/me) Microsoft Graph access for the To-Do-like app:
 *   - Task lists      (/me/todo/lists)                               — CRUD
 *   - Tasks           (/me/todo/lists/{listId}/tasks)                — CRUD + status/importance
 *   - Checklist items (/me/todo/lists/{listId}/tasks/{taskId}/checklistItems) — CRUD
 *
 * All interfaces are defined & exported HERE (do NOT import from src/types).
 *
 * Required delegated scope: Tasks.ReadWrite.
 */

import { graphApi } from './client';

// ───────────────────────── Types ─────────────────────────

export type TaskStatus =
  | 'notStarted'
  | 'inProgress'
  | 'completed'
  | 'waitingOnOthers'
  | 'deferred';

export type TaskImportance = 'low' | 'normal' | 'high';

/** A Graph dateTimeTimeZone value. */
export interface DateTimeTimeZone {
  dateTime: string;
  timeZone: string;
}

export interface ItemBody {
  content: string;
  contentType: 'text' | 'html';
}

export interface TodoList {
  id: string;
  displayName: string;
  wellknownListName?: string;
  isOwner?: boolean;
  isShared?: boolean;
}

export interface TodoTask {
  id: string;
  title: string;
  status: TaskStatus;
  importance: TaskImportance;
  isReminderOn?: boolean;
  dueDateTime?: DateTimeTimeZone | null;
  reminderDateTime?: DateTimeTimeZone | null;
  body?: ItemBody | null;
  createdDateTime?: string;
  lastModifiedDateTime?: string;
  completedDateTime?: DateTimeTimeZone | null;
}

export interface ChecklistItem {
  id: string;
  displayName: string;
  isChecked: boolean;
  createdDateTime?: string;
}

/** Fields accepted when creating / updating a task. */
export interface TaskPatch {
  title?: string;
  status?: TaskStatus;
  importance?: TaskImportance;
  isReminderOn?: boolean;
  dueDateTime?: DateTimeTimeZone | null;
  reminderDateTime?: DateTimeTimeZone | null;
  body?: ItemBody | null;
}

interface ListResponse<T> {
  value: T[];
  '@odata.nextLink'?: string;
}

// ───────────────────────── Lists ─────────────────────────

export async function fetchTodoLists(
  token: string,
  accountIdx: number
): Promise<TodoList[]> {
  const resp = (await graphApi(
    '/me/todo/lists?$top=100',
    token,
    'GET',
    null,
    3,
    accountIdx
  )) as ListResponse<TodoList>;
  return resp.value ?? [];
}

export async function createTodoList(
  displayName: string,
  token: string,
  accountIdx: number
): Promise<TodoList> {
  return graphApi(
    '/me/todo/lists',
    token,
    'POST',
    { displayName },
    3,
    accountIdx
  ) as Promise<TodoList>;
}

export async function renameTodoList(
  listId: string,
  displayName: string,
  token: string,
  accountIdx: number
): Promise<TodoList> {
  return graphApi(
    `/me/todo/lists/${encodeURIComponent(listId)}`,
    token,
    'PATCH',
    { displayName },
    3,
    accountIdx
  ) as Promise<TodoList>;
}

export async function deleteTodoList(
  listId: string,
  token: string,
  accountIdx: number
): Promise<void> {
  await graphApi(
    `/me/todo/lists/${encodeURIComponent(listId)}`,
    token,
    'DELETE',
    null,
    3,
    accountIdx
  );
}

// ───────────────────────── Tasks ─────────────────────────

export async function fetchTasks(
  listId: string,
  token: string,
  accountIdx: number
): Promise<TodoTask[]> {
  const resp = (await graphApi(
    `/me/todo/lists/${encodeURIComponent(listId)}/tasks?$top=100`,
    token,
    'GET',
    null,
    3,
    accountIdx
  )) as ListResponse<TodoTask>;
  return resp.value ?? [];
}

export async function createTask(
  listId: string,
  title: string,
  token: string,
  accountIdx: number
): Promise<TodoTask> {
  return graphApi(
    `/me/todo/lists/${encodeURIComponent(listId)}/tasks`,
    token,
    'POST',
    { title },
    3,
    accountIdx
  ) as Promise<TodoTask>;
}

export async function updateTask(
  listId: string,
  taskId: string,
  patch: TaskPatch,
  token: string,
  accountIdx: number
): Promise<TodoTask> {
  return graphApi(
    `/me/todo/lists/${encodeURIComponent(listId)}/tasks/${encodeURIComponent(taskId)}`,
    token,
    'PATCH',
    patch,
    3,
    accountIdx
  ) as Promise<TodoTask>;
}

export async function deleteTask(
  listId: string,
  taskId: string,
  token: string,
  accountIdx: number
): Promise<void> {
  await graphApi(
    `/me/todo/lists/${encodeURIComponent(listId)}/tasks/${encodeURIComponent(taskId)}`,
    token,
    'DELETE',
    null,
    3,
    accountIdx
  );
}

// ───────────────────── Checklist items (steps) ─────────────────────

export async function fetchChecklistItems(
  listId: string,
  taskId: string,
  token: string,
  accountIdx: number
): Promise<ChecklistItem[]> {
  const resp = (await graphApi(
    `/me/todo/lists/${encodeURIComponent(listId)}/tasks/${encodeURIComponent(taskId)}/checklistItems`,
    token,
    'GET',
    null,
    3,
    accountIdx
  )) as ListResponse<ChecklistItem>;
  return resp.value ?? [];
}

export async function createChecklistItem(
  listId: string,
  taskId: string,
  displayName: string,
  token: string,
  accountIdx: number
): Promise<ChecklistItem> {
  return graphApi(
    `/me/todo/lists/${encodeURIComponent(listId)}/tasks/${encodeURIComponent(taskId)}/checklistItems`,
    token,
    'POST',
    { displayName },
    3,
    accountIdx
  ) as Promise<ChecklistItem>;
}

export async function updateChecklistItem(
  listId: string,
  taskId: string,
  checklistItemId: string,
  patch: { isChecked?: boolean; displayName?: string },
  token: string,
  accountIdx: number
): Promise<ChecklistItem> {
  return graphApi(
    `/me/todo/lists/${encodeURIComponent(listId)}/tasks/${encodeURIComponent(
      taskId
    )}/checklistItems/${encodeURIComponent(checklistItemId)}`,
    token,
    'PATCH',
    patch,
    3,
    accountIdx
  ) as Promise<ChecklistItem>;
}

export async function deleteChecklistItem(
  listId: string,
  taskId: string,
  checklistItemId: string,
  token: string,
  accountIdx: number
): Promise<void> {
  await graphApi(
    `/me/todo/lists/${encodeURIComponent(listId)}/tasks/${encodeURIComponent(
      taskId
    )}/checklistItems/${encodeURIComponent(checklistItemId)}`,
    token,
    'DELETE',
    null,
    3,
    accountIdx
  );
}

// ───────────────────────── Helpers ─────────────────────────

/** Human label for a list, mapping wellknown names to friendly text. */
export function listLabel(list: TodoList): string {
  if (list.wellknownListName === 'defaultList' && !list.displayName) return 'Tasks';
  return list.displayName || 'Untitled list';
}

/** Build a UTC dateTimeTimeZone from a yyyy-mm-dd date input (local midnight). */
export function toUtcDateTime(dateStr: string): DateTimeTimeZone {
  // Interpret the date-only string at UTC midnight so it round-trips cleanly.
  return { dateTime: `${dateStr}T00:00:00.0000000`, timeZone: 'UTC' };
}

/** Extract a yyyy-mm-dd value from a Graph dateTimeTimeZone for <input type=date>. */
export function fromGraphDate(dt?: DateTimeTimeZone | null): string {
  if (!dt?.dateTime) return '';
  return dt.dateTime.slice(0, 10);
}
