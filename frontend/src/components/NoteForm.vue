<script setup>
import { computed, onMounted, ref, useId, watch } from 'vue';
import AppIcon from './AppIcon.vue';

const props = defineProps({
  mode: {
    type: String,
    default: 'create',
    validator: (value) => value === 'create' || value === 'edit',
  },
  initialTitle: {
    type: String,
    default: '',
  },
  initialContent: {
    type: String,
    default: '',
  },
  submitting: {
    type: Boolean,
    default: false,
  },
  serverError: {
    type: Object,
    default: null,
  },
  resetKey: {
    type: Number,
    default: 0,
  },
});

const emit = defineEmits(['submit', 'cancel']);

const uid = useId();
const isEdit = computed(() => props.mode === 'edit');

const titleInputId = computed(() => (isEdit.value ? `edit-title-${uid}` : 'create-title'));
const titleCountId = computed(() => (isEdit.value ? `edit-title-count-${uid}` : 'create-title-count'));
const titleErrorId = computed(() => (isEdit.value ? `edit-title-error-${uid}` : 'create-title-error'));
const contentInputId = computed(() => (isEdit.value ? `edit-content-${uid}` : 'create-content'));
const contentErrorId = computed(() => (isEdit.value ? `edit-content-error-${uid}` : 'create-content-error'));

const title = ref(props.initialTitle);
const content = ref(props.initialContent);
const errors = ref({ title: '', content: '' });
const generalServerError = ref('');
const titleInputRef = ref(null);

const titleDescribedBy = computed(() =>
  errors.value.title ? `${titleCountId.value} ${titleErrorId.value}` : titleCountId.value
);

const isNearTitleLimit = computed(() => title.value.length >= 135 && title.value.length <= 150);
const isOverTitleLimit = computed(() => title.value.length > 150);

const submitLabel = computed(() => {
  if (isEdit.value) {
    return props.submitting ? 'Saving...' : 'Save Changes';
  }
  return props.submitting ? 'Creating...' : 'Create Note';
});

function clearErrors() {
  errors.value = { title: '', content: '' };
  generalServerError.value = '';
}

function reset() {
  title.value = '';
  content.value = '';
  clearErrors();
}

watch(
  () => [props.initialTitle, props.initialContent],
  ([nextTitle, nextContent]) => {
    title.value = nextTitle ?? '';
    content.value = nextContent ?? '';
    clearErrors();
  }
);

watch(
  () => props.resetKey,
  () => {
    if (!isEdit.value) {
      reset();
    }
  }
);

watch(
  () => props.serverError,
  (nextError) => {
    if (!nextError) {
      generalServerError.value = '';
      return;
    }

    const fieldErrors = nextError.fieldErrors ?? {};
    const nextFieldErrors = {
      title: typeof fieldErrors.title === 'string' ? fieldErrors.title : '',
      content: typeof fieldErrors.content === 'string' ? fieldErrors.content : '',
    };

    errors.value = nextFieldErrors;

    const otherFieldMessages = Object.entries(fieldErrors)
      .filter(([key, value]) => key !== 'title' && key !== 'content' && typeof value === 'string' && value)
      .map(([, value]) => value);

    if (otherFieldMessages.length > 0) {
      generalServerError.value = otherFieldMessages.join(' ');
    } else if (!nextFieldErrors.title && !nextFieldErrors.content) {
      generalServerError.value = nextError.message || 'Unable to save note. Please try again.';
    } else {
      generalServerError.value = '';
    }
  },
  { deep: true }
);

onMounted(() => {
  if (isEdit.value) {
    titleInputRef.value?.focus();
    titleInputRef.value?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }
});

function handleTitleInput() {
  if (errors.value.title) {
    errors.value = { ...errors.value, title: '' };
  }
  if (generalServerError.value) {
    generalServerError.value = '';
  }
}

function handleContentInput() {
  if (errors.value.content) {
    errors.value = { ...errors.value, content: '' };
  }
  if (generalServerError.value) {
    generalServerError.value = '';
  }
}

function handleSubmit() {
  if (props.submitting) {
    return;
  }

  const trimmedTitle = title.value.trim();
  const trimmedContent = content.value.trim();
  const nextErrors = { title: '', content: '' };

  if (!trimmedTitle) {
    nextErrors.title = 'Title is required';
  } else if (trimmedTitle.length > 150) {
    nextErrors.title = 'Title must be at most 150 characters';
  }

  if (!trimmedContent) {
    nextErrors.content = 'Content is required';
  }

  errors.value = nextErrors;
  generalServerError.value = '';

  if (nextErrors.title || nextErrors.content) {
    return;
  }

  emit('submit', {
    title: trimmedTitle,
    content: trimmedContent,
  });
}

defineExpose({ reset });
</script>

<template>
  <form
    novalidate
    class="flex flex-col gap-4 min-w-0"
    :data-testid="isEdit ? 'edit-note-form' : 'create-note-form'"
    @submit.prevent="handleSubmit"
  >
    <div
      v-if="generalServerError"
      role="alert"
      class="alert alert-error alert-soft text-sm"
      data-testid="form-error-banner"
    >
      <AppIcon name="alert-triangle" :size="16" />
      <span class="break-words">{{ generalServerError }}</span>
    </div>

    <div class="flex flex-col gap-1.5 min-w-0">
      <div class="flex items-baseline justify-between gap-2">
        <label :for="titleInputId" class="text-xs font-semibold uppercase tracking-wider text-slate-300">
          Title
        </label>
        <span
          :id="titleCountId"
          class="font-mono-num text-xs"
          :class="{
            'text-warning font-semibold': isNearTitleLimit,
            'text-error font-semibold': isOverTitleLimit,
            'text-slate-400': !isNearTitleLimit && !isOverTitleLimit,
          }"
          :data-testid="isEdit ? 'edit-title-counter' : 'create-title-counter'"
        >
          {{ title.length }} / 150
        </span>
      </div>
      <input
        ref="titleInputRef"
        :id="titleInputId"
        v-model="title"
        type="text"
        maxlength="150"
        autocomplete="off"
        placeholder="Enter a concise note title..."
        class="input input-bordered w-full bg-slate-950/80 border-slate-700/80 focus:border-cyan-400 focus:outline-none focus:ring-2 focus:ring-cyan-400/25"
        :class="{ 'input-error border-rose-400': Boolean(errors.title) }"
        :aria-invalid="Boolean(errors.title)"
        :aria-describedby="titleDescribedBy"
        :disabled="submitting"
        :data-testid="isEdit ? 'edit-title-input' : 'create-title-input'"
        @input="handleTitleInput"
      />
      <p
        v-if="errors.title"
        :id="titleErrorId"
        role="alert"
        class="text-xs font-medium text-rose-400 break-words"
        data-testid="title-error"
      >
        {{ errors.title }}
      </p>
    </div>

    <div class="flex flex-col gap-1.5 min-w-0">
      <label :for="contentInputId" class="text-xs font-semibold uppercase tracking-wider text-slate-300">
        Content
      </label>
      <textarea
        :id="contentInputId"
        v-model="content"
        rows="5"
        placeholder="Write your note content..."
        class="textarea textarea-bordered w-full min-h-[124px] bg-slate-950/80 border-slate-700/80 focus:border-cyan-400 focus:outline-none focus:ring-2 focus:ring-cyan-400/25 leading-relaxed"
        :class="{ 'textarea-error border-rose-400': Boolean(errors.content) }"
        :aria-invalid="Boolean(errors.content)"
        :aria-describedby="errors.content ? contentErrorId : undefined"
        :disabled="submitting"
        :data-testid="isEdit ? 'edit-content-input' : 'create-content-input'"
        @input="handleContentInput"
      ></textarea>
      <p
        v-if="errors.content"
        :id="contentErrorId"
        role="alert"
        class="text-xs font-medium text-rose-400 break-words"
        data-testid="content-error"
      >
        {{ errors.content }}
      </p>
    </div>

    <div class="flex flex-wrap gap-2.5 pt-1">
      <button
        type="submit"
        class="btn btn-primary neon-btn-primary gap-2"
        :class="isEdit ? 'flex-1 min-w-[140px]' : 'w-full'"
        :disabled="submitting"
        :data-testid="isEdit ? 'edit-save-btn' : 'create-submit-btn'"
      >
        <span v-if="submitting" class="loading loading-spinner loading-xs" aria-hidden="true"></span>
        <AppIcon v-else :name="isEdit ? 'check' : 'plus'" :size="16" />
        <span>{{ submitLabel }}</span>
      </button>
      <button
        v-if="isEdit"
        type="button"
        class="btn btn-outline border-slate-600 text-slate-200 hover:bg-slate-800 hover:border-slate-500 gap-1.5"
        :disabled="submitting"
        data-testid="edit-cancel-btn"
        @click="emit('cancel')"
      >
        <AppIcon name="x" :size="15" />
        <span>Cancel</span>
      </button>
    </div>
  </form>
</template>
