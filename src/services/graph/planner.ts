/**
 * Microsoft Planner Graph API service.
 *
 * Planner's data model: Groups own Plans → Plans own Buckets (columns) and
 * Tasks (cards). Tasks sit in a bucket and carry a percentComplete, dueDate,
 * assignments and — crucially — an ETag.
 *
 * CONCURRENCY: every PATCH / DELETE on a planner task or bucket REQUIRES an
 * If-Match header carrying that item's current '@odata.etag'. The ETag changes
 * on EVERY successful write, so a stale ETag is rejected (412). Callers must
 * re-read tasks (invalidate the query) after any mutation and never reuse an
 * old ETag.
 *
 * Scopes: Tasks.ReadWrite (tasks/buckets), Group.Read.All (plan discovery).
 */

import { graphApi } from './client';

export interface PlannerGroup {
  id: string;
  displayName: string;
}

export interface PlannerPlan {
  id: string;
  title: string;
}

export interface PlannerBucket {
  id: string;
  name: string;
  orderHint: string;
  planId: string;
  '@odata.etag': string;
}

export interface PlannerAssignment {
  orderHint?: string;
}

export interface PlannerTask {
  id: string;
  title: string;
  percentComplete: number;
  dueDateTime: string | null;
  bucketId: string;
  planId: string;
  priority: number;
  assignments: Record<string, PlannerAssignment>;
  '@odata.etag': string;
}

interface GraphCollection<T> {
  value: T[];
}

interface DirectoryObject {
  id: string;
  displayName?: string;
  '@odata.type'?: string;
}

/**
 * Groups the current user is a member of — Planner plans live under groups,
 * so these are the entry point for plan discovery. We keep only #group objects
 * (memberOf also returns directoryRole and other directory objects).
 */
export async function fetchMyGroups(
  token: string,
  accountIdx: number,
): Promise<PlannerGroup[]> {
  const resp = (await graphApi(
    '/me/memberOf?$select=id,displayName',
    token,
    'GET',
    null,
    3,
    accountIdx,
  )) as GraphCollection<DirectoryObject>;
  return (resp.value ?? [])
    .filter((o) => o['@odata.type'] === '#microsoft.graph.group')
    .map((o) => ({ id: o.id, displayName: o.displayName ?? '(unnamed group)' }));
}

/** Plans owned by a group. */
export async function fetchGroupPlans(
  groupId: string,
  token: string,
  accountIdx: number,
): Promise<PlannerPlan[]> {
  const resp = (await graphApi(
    `/groups/${groupId}/planner/plans`,
    token,
    'GET',
    null,
    3,
    accountIdx,
  )) as GraphCollection<PlannerPlan>;
  return (resp.value ?? []).map((p) => ({ id: p.id, title: p.title }));
}

/** Buckets (columns) of a plan, in orderHint order. */
export async function fetchPlanBuckets(
  planId: string,
  token: string,
  accountIdx: number,
): Promise<PlannerBucket[]> {
  const resp = (await graphApi(
    `/planner/plans/${planId}/buckets`,
    token,
    'GET',
    null,
    3,
    accountIdx,
  )) as GraphCollection<PlannerBucket>;
  const buckets = resp.value ?? [];
  // orderHint is a lexically-sortable string.
  return [...buckets].sort((a, b) =>
    (a.orderHint || '').localeCompare(b.orderHint || ''),
  );
}

/** Tasks (cards) of a plan. */
export async function fetchPlanTasks(
  planId: string,
  token: string,
  accountIdx: number,
): Promise<PlannerTask[]> {
  const resp = (await graphApi(
    `/planner/plans/${planId}/tasks`,
    token,
    'GET',
    null,
    3,
    accountIdx,
  )) as GraphCollection<PlannerTask>;
  return resp.value ?? [];
}

/** Tasks assigned to the current user across all plans ("My tasks"). */
export async function fetchMyTasks(
  token: string,
  accountIdx: number,
): Promise<PlannerTask[]> {
  const resp = (await graphApi(
    '/me/planner/tasks',
    token,
    'GET',
    null,
    3,
    accountIdx,
  )) as GraphCollection<PlannerTask>;
  return resp.value ?? [];
}

/** Create a task in a bucket. */
export async function createTask(
  planId: string,
  bucketId: string,
  title: string,
  token: string,
  accountIdx: number,
): Promise<PlannerTask> {
  return graphApi(
    '/planner/tasks',
    token,
    'POST',
    { planId, bucketId, title },
    3,
    accountIdx,
  ) as Promise<PlannerTask>;
}

/** Create a bucket (column) in a plan. */
export async function createBucket(
  planId: string,
  name: string,
  token: string,
  accountIdx: number,
): Promise<PlannerBucket> {
  return graphApi(
    '/planner/buckets',
    token,
    'POST',
    { planId, name, orderHint: ' !' },
    3,
    accountIdx,
  ) as Promise<PlannerBucket>;
}

export interface TaskPatch {
  title?: string;
  percentComplete?: number;
  dueDateTime?: string | null;
  priority?: number;
}

/**
 * Patch a task. REQUIRES the item's current ETag for the If-Match header —
 * Planner rejects the write otherwise. 'Prefer: return=representation' asks
 * Graph to return the updated task (otherwise 204 No Content).
 */
export async function patchTask(
  taskId: string,
  etag: string,
  patch: TaskPatch,
  token: string,
  accountIdx: number,
): Promise<unknown> {
  return graphApi(
    `/planner/tasks/${taskId}`,
    token,
    'PATCH',
    patch,
    3,
    accountIdx,
    { 'If-Match': etag, Prefer: 'return=representation' },
  );
}

/** Toggle a task between completed (100) and not started (0). */
export async function setTaskComplete(
  taskId: string,
  etag: string,
  complete: boolean,
  token: string,
  accountIdx: number,
): Promise<unknown> {
  return patchTask(
    taskId,
    etag,
    { percentComplete: complete ? 100 : 0 },
    token,
    accountIdx,
  );
}

/** Delete a task. REQUIRES the item's current ETag for the If-Match header. */
export async function deleteTask(
  taskId: string,
  etag: string,
  token: string,
  accountIdx: number,
): Promise<unknown> {
  return graphApi(
    `/planner/tasks/${taskId}`,
    token,
    'DELETE',
    null,
    3,
    accountIdx,
    { 'If-Match': etag },
  );
}
