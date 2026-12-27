/**
 * Microsoft To Do — delegated Graph client.
 *
 * Three-pane layout: lists sidebar · tasks main · task-detail panel.
 * Everything here calls Microsoft Graph through the todo service.
 *
 * Required delegated scope: Tasks.ReadWrite.
 */

import { useEffect, useMemo, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useAccountsStore } from '../../store/accounts';
import { useToast } from '../../app/providers/ToastProvider';
import { Modal } from '../../components/Modal';
import {
  fetchTodoLists,
  createTodoList,
  renameTodoList,
  deleteTodoList,
  fetchTasks,
  createTask,
  updateTask,
  deleteTask,
  fetchChecklistItems,
  createChecklistItem,
  updateChecklistItem,
  deleteChecklistItem,
  toUtcDateTime,
  fromGraphDate,
  type TodoList,
  type TodoTask,
  type TaskPatch,
  type ChecklistItem,
} from '../../services/graph/todo';
import './todo.css';

const SCOPE_HINT = 'Your token likely lacks the Graph scope Tasks.ReadWrite.';

function errMessage(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

// ───────────────────────── Icons ─────────────────────────

function IconList() {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
      <path
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        d="M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01"
      />
    </svg>
  );
}

function IconStar({ filled }: { filled: boolean }) {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
      <path
        d="M12 2l2.9 6.26L22 9.27l-5 4.87L18.18 22 12 18.56 5.82 22 7 14.14 2 9.27l7.1-1.01L12 2z"
        fill={filled ? 'currentColor' : 'none'}
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function IconCheck() {
  return (
    <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true">
      <path
        fill="none"
        stroke="currentColor"
        strokeWidth="2.6"
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M5 12.5l4.5 4.5L19 6.5"
      />
    </svg>
  );
}

function IconTrash() {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
      <path
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"
      />
    </svg>
  );
}

function IconClose() {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
      <path
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        d="M6 6l12 12M18 6L6 18"
      />
    </svg>
  );
}

// ───────────────────────── Component ─────────────────────────

export function TodoView() {
  const { accounts, currentAccountIdx } = useAccountsStore();
  const account = currentAccountIdx >= 0 ? accounts[currentAccountIdx] : null;
  const token = account?.accessToken ?? '';
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const [selectedListId, setSelectedListId] = useState<string | null>(null);
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);
  const [newTaskTitle, setNewTaskTitle] = useState('');
  const [showCompleted, setShowCompleted] = useState(false);
  const [showNewListModal, setShowNewListModal] = useState(false);
  const [newListName, setNewListName] = useState('');
  const [renameTarget, setRenameTarget] = useState<TodoList | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [deleteListTarget, setDeleteListTarget] = useState<TodoList | null>(null);

  // ── Lists query ──
  const listsQuery = useQuery({
    queryKey: ['todo-lists', currentAccountIdx],
    queryFn: () => fetchTodoLists(token, currentAccountIdx),
    enabled: !!account,
  });

  const lists = useMemo(() => listsQuery.data ?? [], [listsQuery.data]);

  // Default-select the first list once lists load (or when the selected list vanishes).
  useEffect(() => {
    if (lists.length === 0) {
      if (selectedListId !== null) setSelectedListId(null);
      return;
    }
    if (!selectedListId || !lists.some((l) => l.id === selectedListId)) {
      setSelectedListId(lists[0].id);
      setSelectedTaskId(null);
    }
  }, [lists, selectedListId]);

  // ── Tasks query ──
  const tasksQuery = useQuery({
    queryKey: ['todo-tasks', currentAccountIdx, selectedListId],
    queryFn: () => fetchTasks(selectedListId as string, token, currentAccountIdx),
    enabled: !!account && !!selectedListId,
  });

  const tasks = useMemo(() => tasksQuery.data ?? [], [tasksQuery.data]);
  const activeTasks = useMemo(
    () => tasks.filter((t) => t.status !== 'completed'),
    [tasks]
  );
  const completedTasks = useMemo(
    () => tasks.filter((t) => t.status === 'completed'),
    [tasks]
  );

  const selectedTask = useMemo(
    () => tasks.find((t) => t.id === selectedTaskId) ?? null,
    [tasks, selectedTaskId]
  );

  function invalidateTasks() {
    queryClient.invalidateQueries({ queryKey: ['todo-tasks', currentAccountIdx, selectedListId] });
  }
  function invalidateLists() {
    queryClient.invalidateQueries({ queryKey: ['todo-lists', currentAccountIdx] });
  }

  // ── List mutations ──
  const createListMut = useMutation({
    mutationFn: (name: string) => createTodoList(name, token, currentAccountIdx),
    onSuccess: (list) => {
      invalidateLists();
      setShowNewListModal(false);
      setNewListName('');
      setSelectedListId(list.id);
      toast('List created', 'success');
    },
    onError: (e) => toast(`Could not create list: ${errMessage(e)}`, 'error'),
  });

  const renameListMut = useMutation({
    mutationFn: ({ id, name }: { id: string; name: string }) =>
      renameTodoList(id, name, token, currentAccountIdx),
    onSuccess: () => {
      invalidateLists();
      setRenameTarget(null);
      toast('List renamed', 'success');
    },
    onError: (e) => toast(`Could not rename list: ${errMessage(e)}`, 'error'),
  });

  const deleteListMut = useMutation({
    mutationFn: (id: string) => deleteTodoList(id, token, currentAccountIdx),
    onSuccess: (_void, id) => {
      invalidateLists();
      if (selectedListId === id) {
        setSelectedListId(null);
        setSelectedTaskId(null);
      }
      setDeleteListTarget(null);
      toast('List deleted', 'success');
    },
    onError: (e) => toast(`Could not delete list: ${errMessage(e)}`, 'error'),
  });

  // ── Task mutations ──
  const addTaskMut = useMutation({
    mutationFn: (title: string) =>
      createTask(selectedListId as string, title, token, currentAccountIdx),
    onSuccess: () => {
      invalidateTasks();
      setNewTaskTitle('');
    },
    onError: (e) => toast(`Could not add task: ${errMessage(e)}`, 'error'),
  });

  const patchTaskMut = useMutation({
    mutationFn: ({ taskId, patch }: { taskId: string; patch: TaskPatch }) =>
      updateTask(selectedListId as string, taskId, patch, token, currentAccountIdx),
    onSuccess: () => invalidateTasks(),
    onError: (e) => toast(`Could not update task: ${errMessage(e)}`, 'error'),
  });

  const deleteTaskMut = useMutation({
    mutationFn: (taskId: string) =>
      deleteTask(selectedListId as string, taskId, token, currentAccountIdx),
    onSuccess: (_void, taskId) => {
      invalidateTasks();
      if (selectedTaskId === taskId) setSelectedTaskId(null);
      toast('Task deleted', 'success');
    },
    onError: (e) => toast(`Could not delete task: ${errMessage(e)}`, 'error'),
  });

  function toggleComplete(task: TodoTask) {
    patchTaskMut.mutate({
      taskId: task.id,
      patch: { status: task.status === 'completed' ? 'notStarted' : 'completed' },
    });
  }

  function toggleImportance(task: TodoTask) {
    patchTaskMut.mutate({
      taskId: task.id,
      patch: { importance: task.importance === 'high' ? 'normal' : 'high' },
    });
  }

  function submitNewTask() {
    const title = newTaskTitle.trim();
    if (!title || !selectedListId) return;
    addTaskMut.mutate(title);
  }

  // ───────────────────── Render guards ─────────────────────

  if (!account) {
    return (
      <div className="todo-view">
        <div className="td-state">
          <p className="td-state-title">No account selected</p>
          <p className="td-state-sub">Add or select an account to use To Do.</p>
        </div>
      </div>
    );
  }

  const selectedList = lists.find((l) => l.id === selectedListId) ?? null;

  return (
    <div className="todo-view">
      <div className="td-body">
        {/* ── Lists sidebar ── */}
        <aside className="td-lists">
          <div className="td-lists-head">
            <span className="td-lists-title">Lists</span>
            <button
              type="button"
              className="td-icon-btn"
              title="New list"
              onClick={() => {
                setNewListName('');
                setShowNewListModal(true);
              }}
            >
              +
            </button>
          </div>

          {listsQuery.isLoading && <div className="td-muted td-pad">Loading lists…</div>}
          {listsQuery.isError && (
            <div className="td-error">
              <p>Couldn't load lists.</p>
              <p className="td-error-hint">{SCOPE_HINT}</p>
              <p className="td-error-detail">{errMessage(listsQuery.error)}</p>
            </div>
          )}
          {!listsQuery.isLoading && !listsQuery.isError && lists.length === 0 && (
            <div className="td-muted td-pad">No lists yet. Create one with +.</div>
          )}

          <nav className="td-lists-nav">
            {lists.map((list) => {
              const isActive = list.id === selectedListId;
              return (
                <div
                  key={list.id}
                  className={`td-list-row${isActive ? ' td-list-row-active' : ''}`}
                >
                  <button
                    type="button"
                    className="td-list-btn"
                    onClick={() => {
                      setSelectedListId(list.id);
                      setSelectedTaskId(null);
                    }}
                  >
                    <span className="td-list-icon">
                      <IconList />
                    </span>
                    <span className="td-list-name">{list.displayName || 'Untitled list'}</span>
                  </button>
                  {list.wellknownListName !== 'defaultList' && (
                    <span className="td-list-actions">
                      <button
                        type="button"
                        className="td-list-action"
                        title="Rename list"
                        onClick={() => {
                          setRenameTarget(list);
                          setRenameValue(list.displayName || '');
                        }}
                      >
                        ✎
                      </button>
                      <button
                        type="button"
                        className="td-list-action"
                        title="Delete list"
                        onClick={() => setDeleteListTarget(list)}
                      >
                        <IconTrash />
                      </button>
                    </span>
                  )}
                </div>
              );
            })}
          </nav>
        </aside>

        {/* ── Tasks main ── */}
        <main className="td-main">
          <header className="td-main-head">
            <h1 className="td-main-title">
              {selectedList ? selectedList.displayName || 'Tasks' : 'Tasks'}
            </h1>
            {!!selectedList && (
              <span className="td-main-count">
                {activeTasks.length} {activeTasks.length === 1 ? 'task' : 'tasks'}
              </span>
            )}
          </header>

          {!selectedListId ? (
            <div className="td-state">
              <p className="td-state-title">Select a list</p>
              <p className="td-state-sub">Pick a list on the left to see its tasks.</p>
            </div>
          ) : (
            <>
              <form
                className="td-add"
                onSubmit={(e) => {
                  e.preventDefault();
                  submitNewTask();
                }}
              >
                <span className="td-add-plus">+</span>
                <input
                  className="td-add-input"
                  placeholder="Add a task"
                  value={newTaskTitle}
                  onChange={(e) => setNewTaskTitle(e.target.value)}
                  disabled={addTaskMut.isPending}
                />
                {newTaskTitle.trim() && (
                  <button type="submit" className="td-add-btn" disabled={addTaskMut.isPending}>
                    {addTaskMut.isPending ? 'Adding…' : 'Add'}
                  </button>
                )}
              </form>

              {tasksQuery.isLoading && <div className="td-muted td-pad">Loading tasks…</div>}
              {tasksQuery.isError && (
                <div className="td-error">
                  <p>Couldn't load tasks.</p>
                  <p className="td-error-hint">{SCOPE_HINT}</p>
                  <p className="td-error-detail">{errMessage(tasksQuery.error)}</p>
                </div>
              )}

              {!tasksQuery.isLoading && !tasksQuery.isError && (
                <div className="td-task-scroll">
                  {activeTasks.length === 0 && completedTasks.length === 0 && (
                    <div className="td-state">
                      <p className="td-state-title">No tasks yet</p>
                      <p className="td-state-sub">Add a task above to get started.</p>
                    </div>
                  )}

                  <ul className="td-task-list">
                    {activeTasks.map((task) => (
                      <TaskRow
                        key={task.id}
                        task={task}
                        selected={task.id === selectedTaskId}
                        onSelect={() => setSelectedTaskId(task.id)}
                        onToggleComplete={() => toggleComplete(task)}
                        onToggleStar={() => toggleImportance(task)}
                      />
                    ))}
                  </ul>

                  {completedTasks.length > 0 && (
                    <div className="td-completed">
                      <button
                        type="button"
                        className="td-completed-head"
                        onClick={() => setShowCompleted((v) => !v)}
                      >
                        <span className={`td-caret${showCompleted ? ' td-caret-open' : ''}`}>▸</span>
                        Completed {completedTasks.length}
                      </button>
                      {showCompleted && (
                        <ul className="td-task-list">
                          {completedTasks.map((task) => (
                            <TaskRow
                              key={task.id}
                              task={task}
                              selected={task.id === selectedTaskId}
                              onSelect={() => setSelectedTaskId(task.id)}
                              onToggleComplete={() => toggleComplete(task)}
                              onToggleStar={() => toggleImportance(task)}
                            />
                          ))}
                        </ul>
                      )}
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </main>

        {/* ── Task detail panel ── */}
        {selectedTask && selectedListId && (
          <TaskDetail
            key={selectedTask.id}
            listId={selectedListId}
            task={selectedTask}
            token={token}
            accountIdx={currentAccountIdx}
            onClose={() => setSelectedTaskId(null)}
            onPatch={(patch) => patchTaskMut.mutate({ taskId: selectedTask.id, patch })}
            onDelete={() => deleteTaskMut.mutate(selectedTask.id)}
            deleting={deleteTaskMut.isPending}
          />
        )}
      </div>

      {/* ── New list modal ── */}
      {showNewListModal && (
        <Modal onClose={() => setShowNewListModal(false)} className="td-modal">
          <h2 className="td-modal-title">New list</h2>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const name = newListName.trim();
              if (name) createListMut.mutate(name);
            }}
          >
            <input
              className="td-modal-input"
              autoFocus
              placeholder="List name"
              value={newListName}
              onChange={(e) => setNewListName(e.target.value)}
            />
            <div className="td-modal-actions">
              <button
                type="button"
                className="td-btn td-btn-ghost"
                onClick={() => setShowNewListModal(false)}
              >
                Cancel
              </button>
              <button
                type="submit"
                className="td-btn td-btn-primary"
                disabled={!newListName.trim() || createListMut.isPending}
              >
                {createListMut.isPending ? 'Creating…' : 'Create'}
              </button>
            </div>
          </form>
        </Modal>
      )}

      {/* ── Rename list modal ── */}
      {renameTarget && (
        <Modal onClose={() => setRenameTarget(null)} className="td-modal">
          <h2 className="td-modal-title">Rename list</h2>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const name = renameValue.trim();
              if (name) renameListMut.mutate({ id: renameTarget.id, name });
            }}
          >
            <input
              className="td-modal-input"
              autoFocus
              value={renameValue}
              onChange={(e) => setRenameValue(e.target.value)}
            />
            <div className="td-modal-actions">
              <button
                type="button"
                className="td-btn td-btn-ghost"
                onClick={() => setRenameTarget(null)}
              >
                Cancel
              </button>
              <button
                type="submit"
                className="td-btn td-btn-primary"
                disabled={!renameValue.trim() || renameListMut.isPending}
              >
                {renameListMut.isPending ? 'Saving…' : 'Save'}
              </button>
            </div>
          </form>
        </Modal>
      )}

      {/* ── Delete list confirm ── */}
      {deleteListTarget && (
        <Modal onClose={() => setDeleteListTarget(null)} className="td-modal">
          <h2 className="td-modal-title">Delete list</h2>
          <p className="td-modal-text">
            Delete “{deleteListTarget.displayName}” and all its tasks? This can't be undone.
          </p>
          <div className="td-modal-actions">
            <button
              type="button"
              className="td-btn td-btn-ghost"
              onClick={() => setDeleteListTarget(null)}
            >
              Cancel
            </button>
            <button
              type="button"
              className="td-btn td-btn-danger"
              disabled={deleteListMut.isPending}
              onClick={() => deleteListMut.mutate(deleteListTarget.id)}
            >
              {deleteListMut.isPending ? 'Deleting…' : 'Delete'}
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}

// ───────────────────────── Task row ─────────────────────────

interface TaskRowProps {
  task: TodoTask;
  selected: boolean;
  onSelect: () => void;
  onToggleComplete: () => void;
  onToggleStar: () => void;
}

function TaskRow({ task, selected, onSelect, onToggleComplete, onToggleStar }: TaskRowProps) {
  const done = task.status === 'completed';
  const due = fromGraphDate(task.dueDateTime);
  return (
    <li className={`td-task${selected ? ' td-task-selected' : ''}`}>
      <button
        type="button"
        className={`td-checkbox${done ? ' td-checkbox-done' : ''}`}
        title={done ? 'Mark not started' : 'Mark complete'}
        onClick={(e) => {
          e.stopPropagation();
          onToggleComplete();
        }}
      >
        {done && <IconCheck />}
      </button>

      <button type="button" className="td-task-main" onClick={onSelect}>
        <span className={`td-task-title${done ? ' td-task-title-done' : ''}`}>{task.title}</span>
        {due && <span className="td-task-due">{formatDue(due)}</span>}
      </button>

      <button
        type="button"
        className={`td-star${task.importance === 'high' ? ' td-star-on' : ''}`}
        title={task.importance === 'high' ? 'Remove importance' : 'Mark important'}
        onClick={(e) => {
          e.stopPropagation();
          onToggleStar();
        }}
      >
        <IconStar filled={task.importance === 'high'} />
      </button>
    </li>
  );
}

function formatDue(dateStr: string): string {
  const d = new Date(`${dateStr}T00:00:00`);
  if (Number.isNaN(d.getTime())) return dateStr;
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

// ───────────────────────── Task detail panel ─────────────────────────

interface TaskDetailProps {
  listId: string;
  task: TodoTask;
  token: string;
  accountIdx: number;
  onClose: () => void;
  onPatch: (patch: TaskPatch) => void;
  onDelete: () => void;
  deleting: boolean;
}

function TaskDetail({
  listId,
  task,
  token,
  accountIdx,
  onClose,
  onPatch,
  onDelete,
  deleting,
}: TaskDetailProps) {
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const [title, setTitle] = useState(task.title);
  const [due, setDue] = useState(fromGraphDate(task.dueDateTime));
  const [notes, setNotes] = useState(task.body?.content ?? '');
  const [newStep, setNewStep] = useState('');

  // Reset local editable fields when a different task is selected.
  useEffect(() => {
    setTitle(task.title);
    setDue(fromGraphDate(task.dueDateTime));
    setNotes(task.body?.content ?? '');
  }, [task.id]);

  // ── Checklist items ──
  const stepsKey = ['todo-steps', accountIdx, listId, task.id];
  const stepsQuery = useQuery({
    queryKey: stepsKey,
    queryFn: () => fetchChecklistItems(listId, task.id, token, accountIdx),
  });
  const steps = stepsQuery.data ?? [];

  function invalidateSteps() {
    queryClient.invalidateQueries({ queryKey: stepsKey });
  }

  const addStepMut = useMutation({
    mutationFn: (name: string) => createChecklistItem(listId, task.id, name, token, accountIdx),
    onSuccess: () => {
      invalidateSteps();
      setNewStep('');
    },
    onError: (e) => toast(`Could not add step: ${errMessage(e)}`, 'error'),
  });

  const toggleStepMut = useMutation({
    mutationFn: (item: ChecklistItem) =>
      updateChecklistItem(
        listId,
        task.id,
        item.id,
        { isChecked: !item.isChecked },
        token,
        accountIdx
      ),
    onSuccess: () => invalidateSteps(),
    onError: (e) => toast(`Could not update step: ${errMessage(e)}`, 'error'),
  });

  const deleteStepMut = useMutation({
    mutationFn: (itemId: string) => deleteChecklistItem(listId, task.id, itemId, token, accountIdx),
    onSuccess: () => invalidateSteps(),
    onError: (e) => toast(`Could not delete step: ${errMessage(e)}`, 'error'),
  });

  function commitTitle() {
    const next = title.trim();
    if (next && next !== task.title) onPatch({ title: next });
    else if (!next) setTitle(task.title);
  }

  function commitDue() {
    const current = fromGraphDate(task.dueDateTime);
    if (due === current) return;
    onPatch({ dueDateTime: due ? toUtcDateTime(due) : null });
  }

  function commitNotes() {
    const current = task.body?.content ?? '';
    if (notes === current) return;
    onPatch({ body: { content: notes, contentType: 'text' } });
  }

  const done = task.status === 'completed';

  return (
    <aside className="td-detail">
      <div className="td-detail-head">
        <button
          type="button"
          className={`td-checkbox${done ? ' td-checkbox-done' : ''}`}
          title={done ? 'Mark not started' : 'Mark complete'}
          onClick={() => onPatch({ status: done ? 'notStarted' : 'completed' })}
        >
          {done && <IconCheck />}
        </button>
        <input
          className="td-detail-title"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          onBlur={commitTitle}
          onKeyDown={(e) => {
            if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
          }}
        />
        <button
          type="button"
          className={`td-star${task.importance === 'high' ? ' td-star-on' : ''}`}
          title={task.importance === 'high' ? 'Remove importance' : 'Mark important'}
          onClick={() => onPatch({ importance: task.importance === 'high' ? 'normal' : 'high' })}
        >
          <IconStar filled={task.importance === 'high'} />
        </button>
        <button type="button" className="td-icon-btn" title="Close" onClick={onClose}>
          <IconClose />
        </button>
      </div>

      <div className="td-detail-body">
        {/* Steps */}
        <section className="td-detail-section">
          <h3 className="td-detail-label">Steps</h3>
          {stepsQuery.isLoading && <p className="td-muted">Loading steps…</p>}
          {stepsQuery.isError && (
            <p className="td-error-detail">Couldn't load steps: {errMessage(stepsQuery.error)}</p>
          )}
          <ul className="td-steps">
            {steps.map((item) => (
              <li key={item.id} className="td-step">
                <button
                  type="button"
                  className={`td-checkbox td-checkbox-sm${item.isChecked ? ' td-checkbox-done' : ''}`}
                  onClick={() => toggleStepMut.mutate(item)}
                  title={item.isChecked ? 'Uncheck' : 'Check'}
                >
                  {item.isChecked && <IconCheck />}
                </button>
                <span className={`td-step-name${item.isChecked ? ' td-step-done' : ''}`}>
                  {item.displayName}
                </span>
                <button
                  type="button"
                  className="td-step-del"
                  title="Delete step"
                  onClick={() => deleteStepMut.mutate(item.id)}
                >
                  <IconClose />
                </button>
              </li>
            ))}
          </ul>
          <form
            className="td-step-add"
            onSubmit={(e) => {
              e.preventDefault();
              const name = newStep.trim();
              if (name) addStepMut.mutate(name);
            }}
          >
            <span className="td-add-plus td-add-plus-sm">+</span>
            <input
              className="td-step-input"
              placeholder="Next step"
              value={newStep}
              onChange={(e) => setNewStep(e.target.value)}
              disabled={addStepMut.isPending}
            />
          </form>
        </section>

        {/* Due date */}
        <section className="td-detail-section">
          <h3 className="td-detail-label">Due date</h3>
          <div className="td-due-row">
            <input
              type="date"
              className="td-date-input"
              value={due}
              onChange={(e) => setDue(e.target.value)}
              onBlur={commitDue}
            />
            {due && (
              <button
                type="button"
                className="td-link-btn"
                onClick={() => {
                  setDue('');
                  onPatch({ dueDateTime: null });
                }}
              >
                Clear
              </button>
            )}
          </div>
        </section>

        {/* Reminder */}
        <section className="td-detail-section">
          <h3 className="td-detail-label">Reminder</h3>
          <label className="td-switch-row">
            <input
              type="checkbox"
              checked={!!task.isReminderOn}
              onChange={(e) => onPatch({ isReminderOn: e.target.checked })}
            />
            <span>{task.isReminderOn ? 'Reminder on' : 'Remind me'}</span>
          </label>
          {task.isReminderOn && task.reminderDateTime?.dateTime && (
            <p className="td-muted td-reminder-when">
              {new Date(task.reminderDateTime.dateTime).toLocaleString()}
            </p>
          )}
        </section>

        {/* Importance */}
        <section className="td-detail-section">
          <h3 className="td-detail-label">Importance</h3>
          <button
            type="button"
            className={`td-importance-btn${task.importance === 'high' ? ' td-importance-on' : ''}`}
            onClick={() => onPatch({ importance: task.importance === 'high' ? 'normal' : 'high' })}
          >
            <IconStar filled={task.importance === 'high'} />
            {task.importance === 'high' ? 'Important' : 'Mark as important'}
          </button>
        </section>

        {/* Notes */}
        <section className="td-detail-section">
          <h3 className="td-detail-label">Notes</h3>
          <textarea
            className="td-notes"
            placeholder="Add a note"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            onBlur={commitNotes}
          />
        </section>
      </div>

      <div className="td-detail-foot">
        {task.createdDateTime && (
          <span className="td-muted td-created">
            Created {new Date(task.createdDateTime).toLocaleDateString()}
          </span>
        )}
        <button
          type="button"
          className="td-btn td-btn-danger-ghost"
          onClick={onDelete}
          disabled={deleting}
        >
          <IconTrash />
          {deleting ? 'Deleting…' : 'Delete task'}
        </button>
      </div>
    </aside>
  );
}
