<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import {
  ApiError,
  createNote,
  deleteNote,
  listNotes,
  updateNote,
} from './api/notes.js';
import AppIcon from './components/AppIcon.vue';
import ConfirmDeleteModal from './components/ConfirmDeleteModal.vue';
import NoteCard from './components/NoteCard.vue';
import NoteForm from './components/NoteForm.vue';

const notes = ref([]);
const searchInput = ref('');
const activeQuery = ref('');

const isLoading = ref(true);
const isRefreshing = ref(false);
const loadError = ref('');
const actionBanner = ref(null);

const isCreating = ref(false);
const createError = ref(null);
const createResetKey = ref(0);

const editingNoteId = ref(null);
const isUpdating = ref(false);
const editError = ref(null);

const noteToDelete = ref(null);
const isDeleting = ref(false);
const deleteError = ref('');

const notesScrollRef = ref(null);

let latestFetchSeq = 0;
let currentAbortController = null;
let searchDebounceTimer = null;
let toastAutoDismissTimer = null;
let skipNextSearchWatch = false;

const noteCountLabel = computed(() => {
  const count = notes.value.length;
  return `${count} ${count === 1 ? 'note' : 'notes'}`;
});

function showToast(type, message) {
  if (toastAutoDismissTimer) {
    clearTimeout(toastAutoDismissTimer);
    toastAutoDismissTimer = null;
  }
  actionBanner.value = { type, message };
  toastAutoDismissTimer = setTimeout(() => {
    actionBanner.value = null;
    toastAutoDismissTimer = null;
  }, 4500);
}

function dismissToast() {
  if (toastAutoDismissTimer) {
    clearTimeout(toastAutoDismissTimer);
    toastAutoDismissTimer = null;
  }
  actionBanner.value = null;
}

async function fetchNotes(rawQuery = activeQuery.value) {
  const query = typeof rawQuery === 'string' ? rawQuery.trim() : '';
  activeQuery.value = query;
  const seq = ++latestFetchSeq;

  if (currentAbortController) {
    currentAbortController.abort();
  }
  const controller = new AbortController();
  currentAbortController = controller;

  loadError.value = '';
  if (notes.value.length === 0) {
    isLoading.value = true;
  } else {
    isRefreshing.value = true;
  }

  try {
    const data = await listNotes(query, { signal: controller.signal });
    if (seq !== latestFetchSeq) {
      return;
    }
    notes.value = data;
  } catch (error) {
    if (error?.name === 'AbortError' || seq !== latestFetchSeq) {
      return;
    }
    loadError.value = error?.message || 'Failed to load notes.';
  } finally {
    if (seq === latestFetchSeq) {
      isLoading.value = false;
      isRefreshing.value = false;
      currentAbortController = null;
    }
  }
}

watch(searchInput, (nextValue) => {
  if (skipNextSearchWatch) {
    skipNextSearchWatch = false;
    return;
  }
  if (searchDebounceTimer) {
    clearTimeout(searchDebounceTimer);
  }
  searchDebounceTimer = setTimeout(() => {
    searchDebounceTimer = null;
    fetchNotes(nextValue);
  }, 250);
});

function handleSearchSubmit() {
  if (searchDebounceTimer) {
    clearTimeout(searchDebounceTimer);
    searchDebounceTimer = null;
  }
  fetchNotes(searchInput.value);
}

function handleClearSearch() {
  if (searchDebounceTimer) {
    clearTimeout(searchDebounceTimer);
    searchDebounceTimer = null;
  }
  if (searchInput.value !== '') {
    skipNextSearchWatch = true;
    searchInput.value = '';
  }
  fetchNotes('');
}

async function handleCreateNote(payload) {
  if (isCreating.value) {
    return;
  }

  isCreating.value = true;
  createError.value = null;
  dismissToast();

  try {
    await createNote(payload);
    createResetKey.value += 1;

    if (searchDebounceTimer) {
      clearTimeout(searchDebounceTimer);
      searchDebounceTimer = null;
    }
    if (searchInput.value !== '') {
      skipNextSearchWatch = true;
      searchInput.value = '';
    }

    await fetchNotes('');
    showToast('success', 'Note created.');
    await nextTick();
    notesScrollRef.value?.scrollTo({ top: 0, behavior: 'smooth' });
  } catch (error) {
    if (error instanceof ApiError) {
      createError.value = {
        message: error.message,
        fieldErrors: error.fieldErrors,
      };
    } else {
      createError.value = {
        message: error?.message || 'Failed to create note.',
        fieldErrors: {},
      };
    }
  } finally {
    isCreating.value = false;
  }
}

function startEdit(note) {
  editingNoteId.value = note.id;
  editError.value = null;
  dismissToast();
}

function cancelEdit() {
  editingNoteId.value = null;
  editError.value = null;
}

async function handleUpdateNote({ id, title, content }) {
  if (isUpdating.value) {
    return;
  }

  isUpdating.value = true;
  editError.value = null;
  dismissToast();

  try {
    await updateNote(id, { title, content });
    editingNoteId.value = null;
    await fetchNotes(activeQuery.value);
    showToast('success', 'Note updated.');
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) {
      editingNoteId.value = null;
      showToast('error', error.message || 'Note was not found. Refreshing notes list.');
      await fetchNotes(activeQuery.value);
    } else if (error instanceof ApiError) {
      editError.value = {
        message: error.message,
        fieldErrors: error.fieldErrors,
      };
    } else {
      editError.value = {
        message: error?.message || 'Failed to update note.',
        fieldErrors: {},
      };
    }
  } finally {
    isUpdating.value = false;
  }
}

function openDeleteModal(note) {
  noteToDelete.value = note;
  deleteError.value = '';
  dismissToast();
}

function closeDeleteModal() {
  if (isDeleting.value) {
    return;
  }
  noteToDelete.value = null;
  deleteError.value = '';
}

async function confirmDelete() {
  if (!noteToDelete.value || isDeleting.value) {
    return;
  }

  const target = noteToDelete.value;
  isDeleting.value = true;
  deleteError.value = '';

  try {
    await deleteNote(target.id);
    if (editingNoteId.value === target.id) {
      editingNoteId.value = null;
      editError.value = null;
    }
    noteToDelete.value = null;
    await fetchNotes(activeQuery.value);
    showToast('success', 'Note deleted.');
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) {
      if (editingNoteId.value === target.id) {
        editingNoteId.value = null;
        editError.value = null;
      }
      noteToDelete.value = null;
      showToast('error', error.message || 'Note was already deleted. Refreshing notes list.');
      await fetchNotes(activeQuery.value);
    } else {
      deleteError.value = error?.message || 'Failed to delete note.';
    }
  } finally {
    isDeleting.value = false;
  }
}

onMounted(() => {
  fetchNotes('');
});

onBeforeUnmount(() => {
  if (searchDebounceTimer) {
    clearTimeout(searchDebounceTimer);
  }
  if (toastAutoDismissTimer) {
    clearTimeout(toastAutoDismissTimer);
  }
  if (currentAbortController) {
    currentAbortController.abort();
  }
});
</script>

<template>
  <div class="w-full max-w-6xl mx-auto p-4 lg:p-6 flex flex-col gap-5 lg:h-screen lg:overflow-hidden">
    <header class="card neon-panel neon-header-line relative overflow-hidden shrink-0">
      <div class="card-body py-3.5 px-5 flex-row flex-wrap items-center justify-between gap-3">
        <div class="flex items-center gap-3 min-w-0">
          <div
            class="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-cyan-500/20 to-purple-500/20 border border-cyan-400/40 text-cyan-300 shadow-[0_0_18px_rgba(34,211,238,0.22)] shrink-0"
            aria-hidden="true"
          >
            <AppIcon name="file-text" :size="20" />
          </div>
          <div class="min-w-0">
            <h1 class="text-xl sm:text-2xl font-bold tracking-tight bg-gradient-to-r from-slate-100 via-cyan-200 to-purple-300 bg-clip-text text-transparent">
              Notes Manager
            </h1>
            <p class="text-xs sm:text-sm text-slate-400">
              Simple File Management System
            </p>
          </div>
        </div>

        <span
          class="badge badge-lg border-cyan-400/35 bg-cyan-500/10 text-cyan-200 font-mono-num gap-2 py-3.5 px-4 shadow-[0_0_14px_rgba(34,211,238,0.12)]"
          aria-live="polite"
          data-testid="notes-count"
        >
          <AppIcon name="layers" :size="15" />
          <span>{{ noteCountLabel }}</span>
        </span>
      </div>
    </header>

    <main class="grid grid-cols-1 lg:grid-cols-[minmax(330px,380px)_minmax(0,1fr)] gap-5 items-start lg:items-stretch lg:flex-1 lg:min-h-0 focus:outline-none" tabindex="-1">
      <section class="card neon-panel lg:self-start lg:max-h-full lg:overflow-y-auto neon-scroll" aria-labelledby="create-heading">
        <div class="card-body p-5 gap-4">
          <div class="flex items-center gap-2.5">
            <span class="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-cyan-500/15 border border-cyan-400/35 text-cyan-300 shrink-0">
              <AppIcon name="file-plus" :size="16" />
            </span>
            <h2 id="create-heading" class="card-title text-base font-semibold text-slate-100">
              New Note
            </h2>
          </div>

          <NoteForm
            mode="create"
            :submitting="isCreating"
            :server-error="createError"
            :reset-key="createResetKey"
            @submit="handleCreateNote"
          />
        </div>
      </section>

      <section class="card neon-panel lg:h-full lg:min-h-0 lg:overflow-hidden" aria-labelledby="notes-heading">
        <div class="card-body p-5 gap-4 lg:h-full lg:min-h-0">
          <div class="flex flex-col gap-3 shrink-0">
            <div class="flex items-center justify-between gap-3">
              <div class="flex items-center gap-2.5 min-w-0">
                <span class="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-purple-500/15 border border-purple-400/40 text-purple-300 shrink-0">
                  <AppIcon name="sparkles" :size="16" />
                </span>
                <h2 id="notes-heading" class="card-title text-base font-semibold text-slate-100">
                  Your Notes
                </h2>
              </div>

              <span v-if="isRefreshing" class="inline-flex items-center gap-2 text-xs font-medium text-cyan-300" role="status">
                <span class="loading loading-dots loading-xs" aria-hidden="true"></span>
                <span>Updating...</span>
              </span>
            </div>

            <form
              role="search"
              class="flex flex-wrap sm:flex-nowrap gap-2 min-w-0"
              data-testid="search-form"
              @submit.prevent="handleSearchSubmit"
            >
              <label for="search-notes-input" class="sr-only">Search notes</label>
              <label class="input input-bordered flex-1 min-w-0 flex items-center gap-2 bg-slate-950/80 border-slate-700/80 focus-within:border-cyan-400 focus-within:outline-none focus-within:ring-2 focus-within:ring-cyan-400/25">
                <AppIcon name="search" :size="16" class="text-slate-400" />
                <input
                  id="search-notes-input"
                  v-model="searchInput"
                  type="search"
                  aria-label="Search notes"
                  placeholder="Search notes by title or content..."
                  class="grow min-w-0 bg-transparent text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none"
                  data-testid="search-input"
                />
              </label>

              <div class="flex gap-2 w-full sm:w-auto shrink-0">
                <button
                  type="submit"
                  class="btn btn-outline border-slate-600/80 text-slate-200 hover:border-cyan-400/70 hover:bg-cyan-500/15 hover:text-cyan-200 flex-1 sm:flex-none gap-1.5"
                  data-testid="search-submit-btn"
                >
                  <AppIcon name="search" :size="15" />
                  <span>Search</span>
                </button>
                <button
                  v-if="searchInput || activeQuery"
                  type="button"
                  class="btn btn-ghost border border-slate-700/70 text-slate-300 hover:bg-slate-800 flex-1 sm:flex-none gap-1.5"
                  data-testid="search-clear-btn"
                  @click="handleClearSearch"
                >
                  <AppIcon name="x" :size="15" />
                  <span>Clear</span>
                </button>
              </div>
            </form>

            <div
              v-if="loadError && notes.length > 0"
              role="alert"
              class="alert alert-error alert-soft flex-wrap justify-between gap-2 text-sm"
              data-testid="notes-error-banner"
            >
              <div class="flex items-center gap-2 min-w-0">
                <AppIcon name="alert-triangle" :size="16" />
                <span class="break-words">{{ loadError }}</span>
              </div>
              <button
                type="button"
                class="btn btn-sm btn-outline gap-1.5"
                data-testid="notes-retry-btn"
                @click="fetchNotes(activeQuery)"
              >
                <AppIcon name="refresh" :size="14" />
                <span>Retry</span>
              </button>
            </div>
          </div>

          <div ref="notesScrollRef" class="flex-1 min-h-0 lg:overflow-y-auto neon-scroll lg:pr-1.5">
            <div
              v-if="isLoading && notes.length === 0"
              role="status"
              aria-busy="true"
              class="card bg-slate-950/50 border border-dashed border-slate-700/80"
              data-testid="notes-loading"
            >
              <div class="card-body items-center text-center py-12 gap-3">
                <span class="loading loading-spinner loading-md text-cyan-400" aria-hidden="true"></span>
                <p class="text-sm text-slate-400">Loading notes...</p>
              </div>
            </div>

            <div
              v-else-if="loadError && notes.length === 0"
              role="alert"
              class="card bg-rose-500/10 border border-rose-500/35"
              data-testid="notes-error-banner"
            >
              <div class="card-body items-center text-center py-10 gap-3">
                <span class="inline-flex h-12 w-12 items-center justify-center rounded-xl bg-rose-500/15 border border-rose-500/35 text-rose-400">
                  <AppIcon name="alert-triangle" :size="22" />
                </span>
                <p class="text-sm text-rose-200 break-words">{{ loadError }}</p>
                <button
                  type="button"
                  class="btn btn-sm btn-outline border-rose-400/50 text-rose-200 hover:bg-rose-500/20 gap-1.5"
                  data-testid="notes-retry-btn"
                  @click="fetchNotes(activeQuery)"
                >
                  <AppIcon name="refresh" :size="14" />
                  <span>Retry</span>
                </button>
              </div>
            </div>

            <div
              v-else-if="notes.length === 0 && activeQuery"
              class="card bg-slate-950/50 border border-dashed border-slate-700/80"
              data-testid="notes-empty-search"
            >
              <div class="card-body items-center text-center py-12 gap-3">
                <span class="inline-flex h-12 w-12 items-center justify-center rounded-xl bg-cyan-500/15 border border-cyan-400/30 text-cyan-300">
                  <AppIcon name="search" :size="22" />
                </span>
                <p class="text-sm text-slate-400 break-words">
                  No notes match "{{ activeQuery }}".
                </p>
                <button
                  type="button"
                  class="btn btn-sm btn-outline border-slate-600 text-slate-200 hover:border-cyan-400/60 gap-1.5"
                  @click="handleClearSearch"
                >
                  <AppIcon name="x" :size="14" />
                  <span>Clear search</span>
                </button>
              </div>
            </div>

            <div
              v-else-if="notes.length === 0"
              class="card bg-slate-950/50 border border-dashed border-slate-700/80"
              data-testid="notes-empty"
            >
              <div class="card-body items-center text-center py-12 gap-3">
                <span class="inline-flex h-12 w-12 items-center justify-center rounded-xl bg-cyan-500/15 border border-cyan-400/30 text-cyan-300">
                  <AppIcon name="file-plus" :size="22" />
                </span>
                <p class="text-sm text-slate-400">
                  No notes yet. Create your first note to get started.
                </p>
              </div>
            </div>

            <ul v-else class="grid grid-cols-1 gap-3.5 pb-1" data-testid="notes-list">
              <NoteCard
                v-for="note in notes"
                :key="note.id"
                :note="note"
                :is-editing="editingNoteId === note.id"
                :is-updating="editingNoteId === note.id && isUpdating"
                :edit-error="editingNoteId === note.id ? editError : null"
                @edit="startEdit"
                @cancel-edit="cancelEdit"
                @save="handleUpdateNote"
                @delete="openDeleteModal"
              />
            </ul>
          </div>
        </div>
      </section>
    </main>

    <!-- Bottom-right daisyUI Toast Notification -->
    <div v-if="actionBanner" class="toast toast-end toast-bottom z-50">
      <div
        :role="actionBanner.type === 'error' ? 'alert' : 'status'"
        class="alert shadow-2xl border backdrop-blur-md flex items-center gap-2.5 max-w-sm"
        :class="
          actionBanner.type === 'error'
            ? 'alert-error bg-rose-950/90 border-rose-500/50 text-rose-100'
            : 'alert-success bg-emerald-950/90 border-emerald-400/50 text-emerald-100'
        "
        data-testid="action-banner"
      >
        <AppIcon
          :name="actionBanner.type === 'error' ? 'alert-triangle' : 'check-circle'"
          :size="17"
        />
        <span class="text-sm font-medium break-words">{{ actionBanner.message }}</span>
        <button
          type="button"
          class="btn btn-ghost btn-xs btn-circle text-current"
          aria-label="Dismiss message"
          @click="dismissToast"
        >
          <AppIcon name="x" :size="14" />
        </button>
      </div>
    </div>

    <ConfirmDeleteModal
      :open="Boolean(noteToDelete)"
      :note="noteToDelete"
      :deleting="isDeleting"
      :error-message="deleteError"
      @cancel="closeDeleteModal"
      @confirm="confirmDelete"
    />
  </div>
</template>
