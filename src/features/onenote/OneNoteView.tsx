/**
 * OneNoteView — a Microsoft OneNote–style workspace over Microsoft Graph.
 *
 * Layout: a 3-pane navigator (Notebooks | Sections | Pages) feeding a page
 * reader on the right. Selecting a notebook loads its sections; a section
 * loads its pages; a page loads its HTML content (rendered via sanitizeHtml).
 *
 * Everything calls Graph for real:
 *   - notebooks / sections / pages metadata via the JSON client
 *   - page content (HTML) + page creation via the raw text/html helper
 *
 * Scope: Notes.ReadWrite (read-only features need only Notes.Read).
 */

import { useEffect, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useAccountsStore } from '../../store/accounts';
import { useToast } from '../../app/providers/ToastProvider';
import { Modal } from '../../components/Modal';
import { sanitizeHtml } from '../../utils/sanitize';
import {
  fetchNotebooks,
  fetchSections,
  fetchPages,
  fetchPageContent,
  createNotebook,
  createSection,
  createPage,
} from '../../services/graph/onenote';
import './onenote.css';

const SCOPE_NOTE = 'Your token likely lacks the Graph scope Notes.ReadWrite.';

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatModified(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  });
}

interface PaneMessageProps {
  kind: 'loading' | 'error' | 'empty';
  text: string;
}

function PaneMessage({ kind, text }: PaneMessageProps) {
  return (
    <div className={`note-pane-msg note-pane-msg-${kind}`}>
      {kind === 'loading' && <span className="note-spinner" aria-hidden="true" />}
      <span>{text}</span>
    </div>
  );
}

type NewMode = 'notebook' | 'section' | 'page';

export function OneNoteView() {
  const { accounts, currentAccountIdx } = useAccountsStore();
  const account = currentAccountIdx >= 0 ? accounts[currentAccountIdx] : null;
  const token = account?.accessToken ?? '';
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const [notebookId, setNotebookId] = useState<string | null>(null);
  const [sectionId, setSectionId] = useState<string | null>(null);
  const [pageId, setPageId] = useState<string | null>(null);

  const [newMode, setNewMode] = useState<NewMode | null>(null);
  const [nameInput, setNameInput] = useState('');
  const [bodyInput, setBodyInput] = useState('');

  // --- Notebooks -----------------------------------------------------------
  const notebooksQ = useQuery({
    queryKey: ['onenote', 'notebooks', account?.id],
    queryFn: () => fetchNotebooks(token, currentAccountIdx),
    enabled: !!account,
  });

  // --- Sections ------------------------------------------------------------
  const sectionsQ = useQuery({
    queryKey: ['onenote', 'sections', account?.id, notebookId],
    queryFn: () => fetchSections(notebookId!, token, currentAccountIdx),
    enabled: !!account && !!notebookId,
  });

  // --- Pages ---------------------------------------------------------------
  const pagesQ = useQuery({
    queryKey: ['onenote', 'pages', account?.id, sectionId],
    queryFn: () => fetchPages(sectionId!, token, currentAccountIdx),
    enabled: !!account && !!sectionId,
  });

  // --- Page content --------------------------------------------------------
  const contentQ = useQuery({
    queryKey: ['onenote', 'content', account?.id, pageId],
    queryFn: () => fetchPageContent(pageId!, token),
    enabled: !!account && !!pageId,
  });

  // Reset downstream selections when an upstream one changes.
  useEffect(() => {
    setSectionId(null);
    setPageId(null);
  }, [notebookId]);
  useEffect(() => {
    setPageId(null);
  }, [sectionId]);

  // --- Mutations -----------------------------------------------------------
  const createMut = useMutation({
    mutationFn: async () => {
      const name = nameInput.trim();
      if (newMode === 'notebook') {
        await createNotebook(name, token, currentAccountIdx);
      } else if (newMode === 'section') {
        if (!notebookId) throw new Error('No notebook selected');
        await createSection(notebookId, name, token, currentAccountIdx);
      } else if (newMode === 'page') {
        if (!sectionId) throw new Error('No section selected');
        await createPage(
          sectionId,
          escapeHtml(name),
          escapeHtml(bodyInput),
          token,
        );
      }
    },
    onSuccess: () => {
      const mode = newMode;
      if (mode === 'notebook') {
        queryClient.invalidateQueries({ queryKey: ['onenote', 'notebooks', account?.id] });
        toast('Notebook created', 'success');
      } else if (mode === 'section') {
        queryClient.invalidateQueries({ queryKey: ['onenote', 'sections', account?.id, notebookId] });
        toast('Section created', 'success');
      } else {
        queryClient.invalidateQueries({ queryKey: ['onenote', 'pages', account?.id, sectionId] });
        toast('Page created', 'success');
      }
      closeModal();
    },
    onError: (err: unknown) => {
      toast(err instanceof Error ? err.message : 'Create failed', 'error');
    },
  });

  function openModal(mode: NewMode) {
    setNewMode(mode);
    setNameInput('');
    setBodyInput('');
  }

  function closeModal() {
    setNewMode(null);
    setNameInput('');
    setBodyInput('');
  }

  const canSubmit = nameInput.trim().length > 0 && !createMut.isPending;

  if (!account) {
    return (
      <div className="onenote-view">
        <PaneMessage kind="empty" text="No account selected" />
      </div>
    );
  }

  const selectedPage = pagesQ.data?.find((p) => p.id === pageId) ?? null;

  const modalTitle =
    newMode === 'notebook'
      ? 'New notebook'
      : newMode === 'section'
        ? 'New section'
        : 'New page';

  return (
    <div className="onenote-view">
      <header className="note-header">
        <div className="note-header-title">
          <svg viewBox="0 0 24 24" className="note-header-icon" aria-hidden="true">
            <path
              fill="currentColor"
              d="M4 3h11l5 5v13a0 0 0 0 1 0 0H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1zm10 1v5h5M7 12h8M7 15h8M7 18h5"
            />
          </svg>
          <span>OneNote</span>
        </div>
        <button
          type="button"
          className="note-btn note-btn-primary"
          onClick={() => openModal('notebook')}
        >
          + New notebook
        </button>
      </header>

      <div className="note-body">
        {/* Notebooks pane */}
        <section className="note-pane note-pane-notebooks">
          <div className="note-pane-head">
            <span className="note-pane-label">Notebooks</span>
          </div>
          <div className="note-pane-list">
            {notebooksQ.isLoading && <PaneMessage kind="loading" text="Loading notebooks…" />}
            {notebooksQ.isError && (
              <PaneMessage kind="error" text={`Couldn't load notebooks. ${SCOPE_NOTE}`} />
            )}
            {notebooksQ.data && notebooksQ.data.length === 0 && (
              <PaneMessage kind="empty" text="No notebooks yet" />
            )}
            {notebooksQ.data?.map((nb) => (
              <button
                key={nb.id}
                type="button"
                className={`note-item${nb.id === notebookId ? ' note-item-active' : ''}`}
                onClick={() => setNotebookId(nb.id)}
              >
                <svg viewBox="0 0 24 24" className="note-item-icon" aria-hidden="true">
                  <path fill="currentColor" d="M6 2h11a1 1 0 0 1 1 1v18a1 1 0 0 1-1 1H6a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2zm0 2v16h11V4H6z" />
                </svg>
                <span className="note-item-text">{nb.displayName}</span>
              </button>
            ))}
          </div>
        </section>

        {/* Sections pane */}
        <section className="note-pane note-pane-sections">
          <div className="note-pane-head">
            <span className="note-pane-label">Sections</span>
            {notebookId && (
              <button
                type="button"
                className="note-add-link"
                onClick={() => openModal('section')}
              >
                + New
              </button>
            )}
          </div>
          <div className="note-pane-list">
            {!notebookId && <PaneMessage kind="empty" text="Select a notebook" />}
            {notebookId && sectionsQ.isLoading && (
              <PaneMessage kind="loading" text="Loading sections…" />
            )}
            {notebookId && sectionsQ.isError && (
              <PaneMessage kind="error" text={`Couldn't load sections. ${SCOPE_NOTE}`} />
            )}
            {notebookId && sectionsQ.data && sectionsQ.data.length === 0 && (
              <PaneMessage kind="empty" text="No sections yet" />
            )}
            {notebookId &&
              sectionsQ.data?.map((sec) => (
                <button
                  key={sec.id}
                  type="button"
                  className={`note-item${sec.id === sectionId ? ' note-item-active' : ''}`}
                  onClick={() => setSectionId(sec.id)}
                >
                  <span className="note-section-dot" aria-hidden="true" />
                  <span className="note-item-text">{sec.displayName}</span>
                </button>
              ))}
          </div>
        </section>

        {/* Pages pane */}
        <section className="note-pane note-pane-pages">
          <div className="note-pane-head">
            <span className="note-pane-label">Pages</span>
            {sectionId && (
              <button
                type="button"
                className="note-add-link"
                onClick={() => openModal('page')}
              >
                + New page
              </button>
            )}
          </div>
          <div className="note-pane-list">
            {!sectionId && <PaneMessage kind="empty" text="Select a section" />}
            {sectionId && pagesQ.isLoading && (
              <PaneMessage kind="loading" text="Loading pages…" />
            )}
            {sectionId && pagesQ.isError && (
              <PaneMessage kind="error" text={`Couldn't load pages. ${SCOPE_NOTE}`} />
            )}
            {sectionId && pagesQ.data && pagesQ.data.length === 0 && (
              <PaneMessage kind="empty" text="No pages yet" />
            )}
            {sectionId &&
              pagesQ.data?.map((pg) => (
                <button
                  key={pg.id}
                  type="button"
                  className={`note-page-item${pg.id === pageId ? ' note-page-item-active' : ''}`}
                  onClick={() => setPageId(pg.id)}
                >
                  <span className="note-page-title">{pg.title || 'Untitled page'}</span>
                  <span className="note-page-date">{formatModified(pg.lastModifiedDateTime)}</span>
                </button>
              ))}
          </div>
        </section>

        {/* Reader */}
        <section className="note-reader">
          {!pageId && (
            <div className="note-reader-empty">
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path
                  fill="currentColor"
                  d="M6 2h11a1 1 0 0 1 1 1v18a1 1 0 0 1-1 1H6a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2zm0 2v16h11V4H6zm3 4h5M9 11h5M9 14h3"
                />
              </svg>
              <p>Select a page to read its contents</p>
            </div>
          )}
          {pageId && (
            <>
              {selectedPage && (
                <div className="note-reader-head">
                  <h1 className="note-reader-title">
                    {selectedPage.title || 'Untitled page'}
                  </h1>
                  <span className="note-reader-meta">
                    Modified {formatModified(selectedPage.lastModifiedDateTime)}
                  </span>
                </div>
              )}
              <div className="note-reader-body">
                {contentQ.isLoading && <PaneMessage kind="loading" text="Loading page…" />}
                {contentQ.isError && (
                  <PaneMessage kind="error" text={`Couldn't load this page. ${SCOPE_NOTE}`} />
                )}
                {contentQ.data !== undefined && (
                  <div
                    className="note-page-html"
                    dangerouslySetInnerHTML={{ __html: sanitizeHtml(contentQ.data) }}
                  />
                )}
              </div>
            </>
          )}
        </section>
      </div>

      {newMode && (
        <Modal onClose={closeModal} className="note-modal">
          <h2 className="note-modal-title">{modalTitle}</h2>
          <label className="note-field">
            <span className="note-field-label">
              {newMode === 'page' ? 'Title' : 'Name'}
            </span>
            <input
              className="note-input"
              type="text"
              value={nameInput}
              autoFocus
              placeholder={newMode === 'page' ? 'Page title' : 'Name'}
              onChange={(e) => setNameInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && newMode !== 'page' && canSubmit) {
                  createMut.mutate();
                }
              }}
            />
          </label>
          {newMode === 'page' && (
            <label className="note-field">
              <span className="note-field-label">Body</span>
              <textarea
                className="note-textarea"
                value={bodyInput}
                rows={5}
                placeholder="Write something…"
                onChange={(e) => setBodyInput(e.target.value)}
              />
            </label>
          )}
          <div className="note-modal-actions">
            <button
              type="button"
              className="note-btn"
              onClick={closeModal}
              disabled={createMut.isPending}
            >
              Cancel
            </button>
            <button
              type="button"
              className="note-btn note-btn-primary"
              onClick={() => createMut.mutate()}
              disabled={!canSubmit}
            >
              {createMut.isPending ? 'Creating…' : 'Create'}
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}
