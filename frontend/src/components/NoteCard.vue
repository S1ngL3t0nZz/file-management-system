<script setup>
import { computed } from 'vue';
import AppIcon from './AppIcon.vue';
import NoteForm from './NoteForm.vue';

const props = defineProps({
  note: {
    type: Object,
    required: true,
  },
  isEditing: {
    type: Boolean,
    default: false,
  },
  isUpdating: {
    type: Boolean,
    default: false,
  },
  editError: {
    type: Object,
    default: null,
  },
});

const emit = defineEmits(['edit', 'delete', 'save', 'cancel-edit']);

function formatTimestamp(isoString) {
  if (!isoString) {
    return 'just now';
  }
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) {
    return String(isoString);
  }
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(date);
}

const formattedUpdatedAt = computed(() => formatTimestamp(props.note.updatedAt));

const timestampTooltip = computed(() => {
  const updated = formatTimestamp(props.note.updatedAt);
  if (!props.note.createdAt) {
    return `Updated ${updated}`;
  }
  const created = formatTimestamp(props.note.createdAt);
  return `Created ${created} • Updated ${updated}`;
});

function handleSave(payload) {
  emit('save', {
    id: props.note.id,
    title: payload.title,
    content: payload.content,
  });
}
</script>

<template>
  <li class="min-w-0 max-w-full">
    <article
      class="card neon-note-card min-w-0 max-w-full"
      :class="{ 'is-editing': isEditing }"
      :data-note-id="note.id"
      data-testid="note-card"
    >
      <div class="card-body p-4 sm:p-5 gap-3.5">
        <template v-if="isEditing">
          <div class="flex items-center justify-between">
            <span class="badge badge-outline border-purple-400/50 bg-purple-500/15 text-purple-200 gap-1.5 py-2.5 px-3 text-xs font-semibold uppercase tracking-wider">
              <AppIcon name="edit" :size="13" />
              <span>Editing note</span>
            </span>
          </div>
          <NoteForm
            mode="edit"
            :initial-title="note.title"
            :initial-content="note.content"
            :submitting="isUpdating"
            :server-error="editError"
            @submit="handleSave"
            @cancel="emit('cancel-edit')"
          />
        </template>

        <template v-else>
          <div class="flex flex-col gap-2 min-w-0">
            <div class="flex items-start gap-2.5 min-w-0">
              <span class="mt-1 text-cyan-400 shrink-0">
                <AppIcon name="file-text" :size="16" />
              </span>
              <h3 class="card-title text-base sm:text-[1.0625rem] font-semibold leading-snug text-slate-100 break-words" data-testid="note-title">
                {{ note.title }}
              </h3>
            </div>
            <p class="text-sm text-slate-300 leading-relaxed whitespace-pre-wrap break-words" data-testid="note-content">
              {{ note.content }}
            </p>
          </div>

          <footer class="card-actions items-center justify-between gap-2.5 pt-3 border-t border-slate-700/60">
            <time
              :datetime="note.updatedAt"
              :title="timestampTooltip"
              class="inline-flex items-center gap-1.5 font-mono-num text-xs text-slate-400"
              data-testid="note-updated-at"
            >
              <AppIcon name="clock" :size="13" />
              <span>Updated {{ formattedUpdatedAt }}</span>
            </time>

            <div class="flex flex-wrap items-center gap-2">
              <button
                type="button"
                class="btn btn-sm btn-outline border-slate-600/80 text-slate-200 hover:border-cyan-400/70 hover:bg-cyan-500/15 hover:text-cyan-200 gap-1.5"
                :aria-label="`Edit ${note.title}`"
                data-testid="note-edit-btn"
                @click="emit('edit', note)"
              >
                <AppIcon name="edit" :size="14" />
                <span>Edit</span>
              </button>
              <button
                type="button"
                class="btn btn-sm btn-outline btn-error border-rose-500/45 text-rose-300 hover:bg-rose-500/20 hover:border-rose-400 hover:text-rose-100 gap-1.5"
                :aria-label="`Delete ${note.title}`"
                data-testid="note-delete-btn"
                @click="emit('delete', note)"
              >
                <AppIcon name="trash" :size="14" />
                <span>Delete</span>
              </button>
            </div>
          </footer>
        </template>
      </div>
    </article>
  </li>
</template>
