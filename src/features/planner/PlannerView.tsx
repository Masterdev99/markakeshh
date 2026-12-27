/**
 * PlannerView — a Microsoft Planner-style board.
 *
 * Source selector (top): either "My tasks" (tasks assigned to me across every
 * plan) or a Group → Plan pair. For a selected plan we render its buckets as
 * columns and its tasks as cards within their bucket. Cards can be created,
 * marked complete, edited (title / progress / due / priority) and deleted;
 * buckets can be created.
 *
 * Planner writes are ETag-guarded: after any mutation we invalidate the tasks
 * query so the next write uses a fresh '@odata.etag' (Graph rejects a stale
 * one with 412).
 */

import { useMemo, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useAccountsStore } from '../../store/accounts';
import { useToast } from '../../app/providers/ToastProvider';
import { Modal } from '../../components/Modal';
import {
  fetchMyGroups,
  fetchGroupPlans,
  fetchPlanBuckets,
  fetchPlanTasks,
  fetchMyTasks,
  createTask,
  createBucket,
  setTaskComplete,
  patchTask,
  deleteTask,
  type PlannerTask,
  type PlannerBucket,
} from '../../services/graph/planner';
import './planner.css';

const SCOPE_NOTE =
  'The token likely lacks the required Graph scope (Tasks.ReadWrite, Group.Read.All). Planner also needs the account to be a member of a Group that owns a plan.';

type Source = 'mytasks' | 'group';

interface ProgressMeta {
  label: string;
  cls: string;
}

function progressMeta(pct: number): ProgressMeta {
  if (pct >= 100) return { label: 'Completed', cls: 'pln-pill-done' };
  if (pct > 0) return { label: 'In progress', cls: 'pln-pill-prog' };
  return { label: 'Not started', cls: 'pln-pill-todo' };
}

function formatDue(iso: string | null): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

function assigneeCount(task: PlannerTask): number {
  return task.assignments ? Object.keys(task.assignments).length : 0;
}

export function PlannerView() {
  const { accounts, currentAccountIdx } = useAccountsStore();
  const account = currentAccountIdx >= 0 ? accounts[currentAccountIdx] : null;
  const { toast } = useToast();
  const qc = useQueryClient();

  const [source, setSource] = useState<Source>('group');
  const [groupId, setGroupId] = useState<string>('');
  const [planId, setPlanId] = useState<string>('');

  const [addingBucket, setAddingBucket] = useState(false);
  const [newBucketName, setNewBucketName] = useState('');
  const [addTaskBucketId, setAddTaskBucketId] = useState<string | null>(null);
  const [newTaskTitle, setNewTaskTitle] = useState('');
  const [editTask, setEditTask] = useState<PlannerTask | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<PlannerTask | null>(null);

  const token = account?.accessToken ?? '';

  // ---- Queries -------------------------------------------------------------
  const groupsQ = useQuery({
    queryKey: ['planner-groups', account?.id],
    queryFn: () => fetchMyGroups(token, currentAccountIdx),
    enabled: !!account,
    staleTime: 5 * 60_000,
  });

  const plansQ = useQuery({
    queryKey: ['planner-plans', account?.id, groupId],
    queryFn: () => fetchGroupPlans(groupId, token, currentAccountIdx),
    enabled: !!account && source === 'group' && !!groupId,
    staleTime: 5 * 60_000,
  });

  const bucketsQ = useQuery({
    queryKey: ['planner-buckets', account?.id, planId],
    queryFn: () => fetchPlanBuckets(planId, token, currentAccountIdx),
    enabled: !!account && source === 'group' && !!planId,
    staleTime: 60_000,
  });

  const tasksQ = useQuery({
    queryKey: ['planner-tasks', account?.id, source, planId],
    queryFn: () =>
      source === 'mytasks'
        ? fetchMyTasks(token, currentAccountIdx)
        : fetchPlanTasks(planId, token, currentAccountIdx),
    enabled: !!account && (source === 'mytasks' || !!planId),
    staleTime: 30_000,
  });

  function invalidateTasks() {
    qc.invalidateQueries({ queryKey: ['planner-tasks', account?.id, source, planId] });
  }

  // ---- Mutations -----------------------------------------------------------
  const addTaskM = useMutation({
    mutationFn: (vars: { bucketId: string; title: string }) =>
      createTask(planId, vars.bucketId, vars.title, token, currentAccountIdx),
    onSuccess: () => {
      toast('Task added', 'success');
      setAddTaskBucketId(null);
      setNewTaskTitle('');
      invalidateTasks();
    },
    onError: (e: Error) => toast(`Could not add task: ${e.message}`, 'error'),
  });

  const addBucketM = useMutation({
    mutationFn: (name: string) => createBucket(planId, name, token, currentAccountIdx),
    onSuccess: () => {
      toast('Bucket added', 'success');
      setAddingBucket(false);
      setNewBucketName('');
      qc.invalidateQueries({ queryKey: ['planner-buckets', account?.id, planId] });
    },
    onError: (e: Error) => toast(`Could not add bucket: ${e.message}`, 'error'),
  });

  const toggleM = useMutation({
    mutationFn: (task: PlannerTask) =>
      setTaskComplete(
        task.id,
        task['@odata.etag'],
        task.percentComplete < 100,
        token,
        currentAccountIdx,
      ),
    onSuccess: () => invalidateTasks(),
    onError: (e: Error) => toast(`Could not update task: ${e.message}`, 'error'),
  });

  const editM = useMutation({
    mutationFn: (vars: {
      task: PlannerTask;
      title: string;
      percentComplete: number;
      dueDateTime: string | null;
      priority: number;
    }) =>
      patchTask(
        vars.task.id,
        vars.task['@odata.etag'],
        {
          title: vars.title,
          percentComplete: vars.percentComplete,
          dueDateTime: vars.dueDateTime,
          priority: vars.priority,
        },
        token,
        currentAccountIdx,
      ),
    onSuccess: () => {
      toast('Task updated', 'success');
      setEditTask(null);
      invalidateTasks();
    },
    onError: (e: Error) => toast(`Could not save task: ${e.message}`, 'error'),
  });

  const deleteM = useMutation({
    mutationFn: (task: PlannerTask) =>
      deleteTask(task.id, task['@odata.etag'], token, currentAccountIdx),
    onSuccess: () => {
      toast('Task deleted', 'success');
      setConfirmDelete(null);
      invalidateTasks();
    },
    onError: (e: Error) => toast(`Could not delete task: ${e.message}`, 'error'),
  });

  // ---- Derived -------------------------------------------------------------
  const tasks = tasksQ.data ?? [];
  const buckets = bucketsQ.data ?? [];

  const tasksByBucket = useMemo(() => {
    const map = new Map<string, PlannerTask[]>();
    for (const t of tasks) {
      const arr = map.get(t.bucketId) ?? [];
      arr.push(t);
      map.set(t.bucketId, arr);
    }
    return map;
  }, [tasks]);

  const columns: PlannerBucket[] =
    source === 'mytasks'
      ? [{ id: '__mine__', name: 'My tasks', orderHint: '', planId: '', '@odata.etag': '' }]
      : buckets;

  // ---- Render helpers ------------------------------------------------------
  function renderCard(task: PlannerTask) {
    const meta = progressMeta(task.percentComplete);
    const due = formatDue(task.dueDateTime);
    const count = assigneeCount(task);
    return (
      <div key={task.id} className="pln-card">
        <div className="pln-card-top">
          <button
            type="button"
            className={`pln-check${task.percentComplete >= 100 ? ' pln-check-done' : ''}`}
            title={task.percentComplete >= 100 ? 'Mark not started' : 'Mark complete'}
            onClick={() => toggleM.mutate(task)}
            disabled={toggleM.isPending}
          >
            {task.percentComplete >= 100 ? '✓' : ''}
          </button>
          <span className="pln-card-title">{task.title || '(no title)'}</span>
        </div>
        <div className="pln-card-meta">
          <span className={`pln-pill ${meta.cls}`}>{meta.label}</span>
          {due && <span className="pln-due">📅 {due}</span>}
          {count > 0 && (
            <span className="pln-assignees" title={`${count} assignee(s)`}>
              👤 {count}
            </span>
          )}
        </div>
        <div className="pln-card-actions">
          <button type="button" className="pln-link" onClick={() => setEditTask(task)}>
            Edit
          </button>
          <button
            type="button"
            className="pln-link pln-link-danger"
            onClick={() => setConfirmDelete(task)}
          >
            Delete
          </button>
        </div>
      </div>
    );
  }

  function renderColumn(col: PlannerBucket) {
    const colTasks =
      source === 'mytasks' ? tasks : tasksByBucket.get(col.id) ?? [];
    return (
      <div key={col.id} className="pln-col">
        <div className="pln-col-head">
          <span className="pln-col-name">{col.name}</span>
          <span className="pln-col-count">{colTasks.length}</span>
        </div>
        <div className="pln-col-body">
          {colTasks.length === 0 && <div className="pln-col-empty">No tasks</div>}
          {colTasks.map(renderCard)}
        </div>
        {source === 'group' && (
          <div className="pln-col-foot">
            {addTaskBucketId === col.id ? (
              <div className="pln-add-form">
                <input
                  className="pln-input"
                  autoFocus
                  placeholder="Task title"
                  value={newTaskTitle}
                  onChange={(e) => setNewTaskTitle(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && newTaskTitle.trim()) {
                      addTaskM.mutate({ bucketId: col.id, title: newTaskTitle.trim() });
                    }
                    if (e.key === 'Escape') setAddTaskBucketId(null);
                  }}
                />
                <div className="pln-add-btns">
                  <button
                    type="button"
                    className="pln-btn pln-btn-primary"
                    disabled={!newTaskTitle.trim() || addTaskM.isPending}
                    onClick={() =>
                      addTaskM.mutate({ bucketId: col.id, title: newTaskTitle.trim() })
                    }
                  >
                    Add
                  </button>
                  <button
                    type="button"
                    className="pln-btn"
                    onClick={() => {
                      setAddTaskBucketId(null);
                      setNewTaskTitle('');
                    }}
                  >
                    Cancel
                  </button>
                </div>
              </div>
            ) : (
              <button
                type="button"
                className="pln-add-task"
                onClick={() => {
                  setAddTaskBucketId(col.id);
                  setNewTaskTitle('');
                }}
              >
                + Add task
              </button>
            )}
          </div>
        )}
      </div>
    );
  }

  // ---- Board states --------------------------------------------------------
  const boardLoading =
    source === 'mytasks'
      ? tasksQ.isLoading
      : bucketsQ.isLoading || tasksQ.isLoading;
  const boardError =
    source === 'mytasks'
      ? tasksQ.error
      : bucketsQ.error || tasksQ.error;

  return (
    <div className="planner-view">
      {/* Toolbar */}
      <div className="pln-toolbar">
        <div className="pln-source-tabs">
          <button
            type="button"
            className={`pln-tab${source === 'group' ? ' pln-tab-active' : ''}`}
            onClick={() => setSource('group')}
          >
            Plan
          </button>
          <button
            type="button"
            className={`pln-tab${source === 'mytasks' ? ' pln-tab-active' : ''}`}
            onClick={() => setSource('mytasks')}
          >
            My tasks
          </button>
        </div>

        {source === 'group' && (
          <>
            <select
              className="pln-select"
              value={groupId}
              onChange={(e) => {
                setGroupId(e.target.value);
                setPlanId('');
              }}
              disabled={groupsQ.isLoading}
            >
              <option value="">
                {groupsQ.isLoading ? 'Loading groups…' : 'Select a group…'}
              </option>
              {(groupsQ.data ?? []).map((g) => (
                <option key={g.id} value={g.id}>
                  {g.displayName}
                </option>
              ))}
            </select>

            <select
              className="pln-select"
              value={planId}
              onChange={(e) => setPlanId(e.target.value)}
              disabled={!groupId || plansQ.isLoading}
            >
              <option value="">
                {plansQ.isLoading ? 'Loading plans…' : 'Select a plan…'}
              </option>
              {(plansQ.data ?? []).map((p) => (
                <option key={p.id} value={p.id}>
                  {p.title}
                </option>
              ))}
            </select>

            {planId && (
              <button
                type="button"
                className="pln-btn pln-btn-primary pln-toolbar-right"
                onClick={() => {
                  setAddingBucket(true);
                  setNewBucketName('');
                }}
              >
                + Add bucket
              </button>
            )}
          </>
        )}
      </div>

      {/* Body */}
      {!account && <div className="pln-note">No account selected.</div>}

      {account && groupsQ.error && source === 'group' && (
        <div className="pln-note pln-note-error">
          Failed to load groups. {SCOPE_NOTE}
        </div>
      )}

      {account && source === 'group' && !planId && !groupsQ.error && (
        <div className="pln-note">
          Pick a group and a plan to open its board.
        </div>
      )}

      {account && (source === 'mytasks' || planId) && (
        <>
          {boardLoading && <div className="pln-note">Loading board…</div>}
          {!boardLoading && boardError && (
            <div className="pln-note pln-note-error">
              Failed to load the board. {SCOPE_NOTE}
            </div>
          )}
          {!boardLoading && !boardError && columns.length === 0 && (
            <div className="pln-note">
              This plan has no buckets yet. Add one to get started.
            </div>
          )}
          {!boardLoading && !boardError && columns.length > 0 && (
            <div className="pln-board">
              {columns.map(renderColumn)}
              {source === 'mytasks' && tasks.length === 0 && (
                <div className="pln-note">No tasks assigned to you.</div>
              )}
            </div>
          )}
        </>
      )}

      {/* Add bucket modal */}
      {addingBucket && (
        <Modal onClose={() => setAddingBucket(false)}>
          <div className="pln-modal">
            <h3 className="pln-modal-title">New bucket</h3>
            <input
              className="pln-input"
              autoFocus
              placeholder="Bucket name"
              value={newBucketName}
              onChange={(e) => setNewBucketName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && newBucketName.trim()) {
                  addBucketM.mutate(newBucketName.trim());
                }
              }}
            />
            <div className="pln-modal-btns">
              <button
                type="button"
                className="pln-btn pln-btn-primary"
                disabled={!newBucketName.trim() || addBucketM.isPending}
                onClick={() => addBucketM.mutate(newBucketName.trim())}
              >
                {addBucketM.isPending ? 'Adding…' : 'Add bucket'}
              </button>
              <button
                type="button"
                className="pln-btn"
                onClick={() => setAddingBucket(false)}
              >
                Cancel
              </button>
            </div>
          </div>
        </Modal>
      )}

      {/* Edit task modal */}
      {editTask && (
        <EditTaskModal
          task={editTask}
          saving={editM.isPending}
          onClose={() => setEditTask(null)}
          onSave={(vals) => editM.mutate({ task: editTask, ...vals })}
        />
      )}

      {/* Delete confirm modal */}
      {confirmDelete && (
        <Modal onClose={() => setConfirmDelete(null)}>
          <div className="pln-modal">
            <h3 className="pln-modal-title">Delete task</h3>
            <p className="pln-modal-text">
              Delete “{confirmDelete.title || '(no title)'}”? This cannot be undone.
            </p>
            <div className="pln-modal-btns">
              <button
                type="button"
                className="pln-btn pln-btn-danger"
                disabled={deleteM.isPending}
                onClick={() => deleteM.mutate(confirmDelete)}
              >
                {deleteM.isPending ? 'Deleting…' : 'Delete'}
              </button>
              <button
                type="button"
                className="pln-btn"
                onClick={() => setConfirmDelete(null)}
              >
                Cancel
              </button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Edit modal — kept as a child component so its local form state resets cleanly
// each time a different task is opened.
// ---------------------------------------------------------------------------

const PRIORITIES: Array<{ value: number; label: string }> = [
  { value: 1, label: 'Urgent' },
  { value: 3, label: 'Important' },
  { value: 5, label: 'Medium' },
  { value: 9, label: 'Low' },
];

interface EditValues {
  title: string;
  percentComplete: number;
  dueDateTime: string | null;
  priority: number;
}

function EditTaskModal({
  task,
  saving,
  onClose,
  onSave,
}: {
  task: PlannerTask;
  saving: boolean;
  onClose: () => void;
  onSave: (vals: EditValues) => void;
}) {
  const [title, setTitle] = useState(task.title ?? '');
  const [pct, setPct] = useState<number>(
    task.percentComplete >= 100 ? 100 : task.percentComplete > 0 ? 50 : 0,
  );
  const [due, setDue] = useState<string>(
    task.dueDateTime ? task.dueDateTime.slice(0, 10) : '',
  );
  const [priority, setPriority] = useState<number>(task.priority ?? 5);

  function save() {
    onSave({
      title: title.trim() || task.title,
      percentComplete: pct,
      // Graph expects a full ISO datetime; midday UTC avoids day-shift surprises.
      dueDateTime: due ? `${due}T12:00:00Z` : null,
      priority,
    });
  }

  return (
    <Modal onClose={onClose}>
      <div className="pln-modal">
        <h3 className="pln-modal-title">Edit task</h3>

        <label className="pln-field">
          <span className="pln-field-label">Title</span>
          <input
            className="pln-input"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
        </label>

        <label className="pln-field">
          <span className="pln-field-label">Progress</span>
          <select
            className="pln-input"
            value={pct}
            onChange={(e) => setPct(Number(e.target.value))}
          >
            <option value={0}>Not started</option>
            <option value={50}>In progress</option>
            <option value={100}>Completed</option>
          </select>
        </label>

        <label className="pln-field">
          <span className="pln-field-label">Due date</span>
          <input
            type="date"
            className="pln-input"
            value={due}
            onChange={(e) => setDue(e.target.value)}
          />
        </label>

        <label className="pln-field">
          <span className="pln-field-label">Priority</span>
          <select
            className="pln-input"
            value={priority}
            onChange={(e) => setPriority(Number(e.target.value))}
          >
            {PRIORITIES.map((p) => (
              <option key={p.value} value={p.value}>
                {p.label}
              </option>
            ))}
          </select>
        </label>

        <div className="pln-modal-btns">
          <button
            type="button"
            className="pln-btn pln-btn-primary"
            disabled={saving}
            onClick={save}
          >
            {saving ? 'Saving…' : 'Save'}
          </button>
          <button type="button" className="pln-btn" onClick={onClose}>
            Cancel
          </button>
        </div>
      </div>
    </Modal>
  );
}
