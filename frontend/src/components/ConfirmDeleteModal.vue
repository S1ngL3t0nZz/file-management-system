<script setup>
import { nextTick, onBeforeUnmount, ref, watch } from 'vue';
import AppIcon from './AppIcon.vue';

const props = defineProps({
  open: {
    type: Boolean,
    default: false,
  },
  note: {
    type: Object,
    default: null,
  },
  deleting: {
    type: Boolean,
    default: false,
  },
  errorMessage: {
    type: String,
    default: '',
  },
});

const emit = defineEmits(['cancel', 'confirm']);

const cancelBtnRef = ref(null);
const confirmBtnRef = ref(null);
let previouslyFocusedElement = null;

function handleCancel() {
  if (!props.deleting) {
    emit('cancel');
  }
}

function handleKeydown(event) {
  if (!props.open) {
    return;
  }

  if (event.key === 'Escape') {
    event.preventDefault();
    handleCancel();
    return;
  }

  if (event.key === 'Tab') {
    const focusables = [cancelBtnRef.value, confirmBtnRef.value].filter(
      (el) => el && !el.disabled
    );
    if (focusables.length === 0) {
      return;
    }
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }
}

watch(
  () => props.open,
  async (isOpen, wasOpen) => {
    if (isOpen && !wasOpen) {
      previouslyFocusedElement = document.activeElement;
      window.addEventListener('keydown', handleKeydown);
      await nextTick();
      cancelBtnRef.value?.focus();
    } else if (!isOpen && wasOpen) {
      window.removeEventListener('keydown', handleKeydown);
      await nextTick();
      if (
        previouslyFocusedElement &&
        typeof previouslyFocusedElement.focus === 'function' &&
        document.contains(previouslyFocusedElement)
      ) {
        previouslyFocusedElement.focus();
      } else {
        const fallback =
          document.querySelector('#search-notes-input') ||
          document.querySelector('main');
        fallback?.focus?.();
      }
      previouslyFocusedElement = null;
    }
  }
);

onBeforeUnmount(() => {
  window.removeEventListener('keydown', handleKeydown);
});
</script>

<template>
  <Teleport to="body">
    <div
      v-if="open"
      class="modal modal-open bg-slate-950/75 backdrop-blur-sm"
      @click.self="handleCancel"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="delete-modal-title"
        aria-describedby="delete-modal-desc"
        class="modal-box bg-slate-900 border border-rose-500/40 shadow-2xl max-w-md flex flex-col gap-3.5"
        tabindex="-1"
        data-testid="confirm-delete-modal"
      >
        <div class="flex items-center gap-3">
          <span class="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-rose-500/15 border border-rose-500/40 text-rose-400 shrink-0">
            <AppIcon name="alert-triangle" :size="20" />
          </span>
          <h2 id="delete-modal-title" class="text-lg font-bold text-slate-100">
            Delete note?
          </h2>
        </div>

        <p id="delete-modal-desc" class="text-sm text-slate-300">
          Are you sure you want to delete this note? This action cannot be undone.
        </p>

        <p
          v-if="note?.title"
          class="rounded-xl bg-slate-950/80 border border-slate-700/80 px-3.5 py-2.5 text-sm font-semibold text-slate-100 max-h-28 overflow-y-auto break-words"
          data-testid="confirm-delete-title-preview"
        >
          "{{ note.title }}"
        </p>

        <div
          v-if="errorMessage"
          role="alert"
          class="alert alert-error alert-soft text-sm"
          data-testid="confirm-delete-error"
        >
          <AppIcon name="alert-triangle" :size="16" />
          <span class="break-words">{{ errorMessage }}</span>
        </div>

        <div class="modal-action mt-1">
          <button
            ref="cancelBtnRef"
            type="button"
            class="btn btn-outline border-slate-600 text-slate-200 hover:bg-slate-800 gap-1.5"
            :disabled="deleting"
            data-testid="confirm-delete-cancel-btn"
            @click="handleCancel"
          >
            <AppIcon name="x" :size="15" />
            <span>Cancel</span>
          </button>
          <button
            ref="confirmBtnRef"
            type="button"
            class="btn btn-error text-white gap-1.5 shadow-lg shadow-rose-500/25"
            :disabled="deleting"
            data-testid="confirm-delete-confirm-btn"
            @click="emit('confirm')"
          >
            <span v-if="deleting" class="loading loading-spinner loading-xs" aria-hidden="true"></span>
            <AppIcon v-else name="trash" :size="15" />
            <span>{{ deleting ? 'Deleting...' : 'Delete' }}</span>
          </button>
        </div>
      </div>
    </div>
  </Teleport>
</template>
