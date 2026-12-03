const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL ?? '').replace(/\/+$/, '');

export class ApiError extends Error {
  constructor({
    status = 0,
    message = 'Request failed',
    fieldErrors = {},
    timestamp = null,
  } = {}) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.fieldErrors = fieldErrors;
    this.timestamp = timestamp;
  }
}

async function request(path, options = {}) {
  const url = `${API_BASE_URL}${path}`;
  const headers = {
    Accept: 'application/json',
    ...(options.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    ...options.headers,
  };

  let response;
  try {
    response = await fetch(url, { ...options, headers });
  } catch (error) {
    if (error?.name === 'AbortError') {
      throw error;
    }
    throw new ApiError({
      status: 0,
      message: 'Network error: unable to reach the server.',
    });
  }

  if (response.status === 204) {
    return null;
  }

  const rawText = await response.text();
  let data = null;
  if (rawText) {
    try {
      data = JSON.parse(rawText);
    } catch {
      data = null;
    }
  }

  if (!response.ok) {
    const message =
      (data && typeof data === 'object' && (data.message || data.error)) ||
      response.statusText ||
      `Request failed (${response.status})`;
    const fieldErrors =
      data &&
      typeof data === 'object' &&
      data.fieldErrors &&
      typeof data.fieldErrors === 'object' &&
      !Array.isArray(data.fieldErrors)
        ? data.fieldErrors
        : {};
    const timestamp =
      (data && typeof data === 'object' && data.timestamp) || null;

    throw new ApiError({
      status: response.status,
      message,
      fieldErrors,
      timestamp,
    });
  }

  return data;
}

export async function listNotes(query = '', { signal } = {}) {
  const trimmed = typeof query === 'string' ? query.trim() : '';
  const path = trimmed
    ? `/api/notes?q=${encodeURIComponent(trimmed)}`
    : '/api/notes';
  const data = await request(path, { method: 'GET', signal });
  return Array.isArray(data) ? data : [];
}

export async function getNote(id) {
  return request(`/api/notes/${encodeURIComponent(id)}`, { method: 'GET' });
}

export async function createNote({ title, content }) {
  return request('/api/notes', {
    method: 'POST',
    body: JSON.stringify({ title, content }),
  });
}

export async function updateNote(id, { title, content }) {
  return request(`/api/notes/${encodeURIComponent(id)}`, {
    method: 'PUT',
    body: JSON.stringify({ title, content }),
  });
}

export async function deleteNote(id) {
  await request(`/api/notes/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
  return null;
}

export async function checkHealth() {
  return request('/api/health', { method: 'GET' });
}
