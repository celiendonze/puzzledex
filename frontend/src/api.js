const BASE_URL = '/api';

export async function request(endpoint, options = {}) {
  const url = `${BASE_URL}${endpoint}`;
  const config = {
    ...options,
    headers: {
      ...(options.headers || {}),
    },
  };

  // Si le body n'est pas FormData, ajouter application/json
  if (options.body && !(options.body instanceof FormData)) {
    config.headers['Content-Type'] = 'application/json';
    config.body = JSON.stringify(options.body);
  }

  const response = await fetch(url, config);

  if (!response.ok) {
    let errorDetail = 'Une erreur est survenue';
    try {
      const errJson = await response.json();
      if (Array.isArray(errJson.detail)) {
        errorDetail = errJson.detail.map(e => e.msg || JSON.stringify(e)).join(', ');
      } else if (typeof errJson.detail === 'string' && errJson.detail) {
        errorDetail = errJson.detail;
      }
    } catch (_) {}
    throw new Error(errorDetail);
  }

  if (response.status === 204) {
    return null;
  }

  return response.json();
}

// Utilitaire pour formater une Date au format attendu par <input type="datetime-local"> (heure locale)
export function toLocalDateTimeInput(dateInput = new Date()) {
  const d = dateInput instanceof Date ? dateInput : new Date(dateInput);
  if (Number.isNaN(d.getTime())) {
    return toLocalDateTimeInput(new Date());
  }
  const offsetMs = d.getTimezoneOffset() * 60000;
  return new Date(d.getTime() - offsetMs).toISOString().slice(0, 16);
}

// --- PUZZLES ---
export function getPuzzles(params = {}) {
  const query = new URLSearchParams();
  Object.entries(params).forEach(([key, val]) => {
    if (val !== undefined && val !== null && val !== '') {
      query.append(key, val);
    }
  });
  const qs = query.toString();
  return request(qs ? `/puzzles?${qs}` : '/puzzles');
}

export function getPuzzle(id) {
  return request(`/puzzles/${id}`);
}

export function createPuzzle(data) {
  return request('/puzzles', { method: 'POST', body: data });
}

export function updatePuzzle(id, data) {
  return request(`/puzzles/${id}`, { method: 'PUT', body: data });
}

export function deletePuzzle(id) {
  return request(`/puzzles/${id}`, { method: 'DELETE' });
}

export function getBrands() {
  return request('/puzzles/meta/brands');
}

// --- ASSEMBLIES (RÉALISATIONS) ---
export function startNewAssembly(puzzleId, notes = null) {
  return request(`/puzzles/${puzzleId}/assemblies`, {
    method: 'POST',
    body: { notes },
  });
}

export function getAssemblies(puzzleId) {
  return request(`/puzzles/${puzzleId}/assemblies`);
}

export function updateAssembly(assemblyId, data) {
  return request(`/assemblies/${assemblyId}`, {
    method: 'PUT',
    body: data,
  });
}

export function deleteAssembly(assemblyId) {
  return request(`/assemblies/${assemblyId}`, { method: 'DELETE' });
}

export function addManualTime(puzzleId, data) {
  return request(`/puzzles/${puzzleId}/manual-time`, {
    method: 'POST',
    body: data,
  });
}

// --- CHRONOMÈTRE PERSISTÉ EN BASE (MULTI-APPAREILS) ---
export function startAssemblyTimer(assemblyId) {
  return request(`/assemblies/${assemblyId}/timer/start`, { method: 'POST' });
}

export function pauseAssemblyTimer(assemblyId) {
  return request(`/assemblies/${assemblyId}/timer/pause`, { method: 'POST' });
}

export function resetAssemblyTimer(assemblyId) {
  return request(`/assemblies/${assemblyId}/timer/reset`, { method: 'POST' });
}

export function finishAssemblyTimer(assemblyId, notes = null) {
  return request(`/assemblies/${assemblyId}/timer/finish`, {
    method: 'POST',
    body: { notes: notes || null },
  });
}

// --- SESSIONS ---
export function createSession(assemblyId, data) {
  return request(`/assemblies/${assemblyId}/sessions`, {
    method: 'POST',
    body: data,
  });
}

export function updateSession(sessionId, data) {
  return request(`/sessions/${sessionId}`, {
    method: 'PUT',
    body: data,
  });
}

export function deleteSession(sessionId) {
  return request(`/sessions/${sessionId}`, { method: 'DELETE' });
}

// --- IMAGES ---
export function uploadImage(puzzleId, file, isCover = false) {
  const formData = new FormData();
  formData.append('file', file);
  formData.append('is_cover', isCover ? 'true' : 'false');
  return request(`/puzzles/${puzzleId}/images`, {
    method: 'POST',
    body: formData,
  });
}

export function setCoverImage(puzzleId, imageId) {
  return request(`/puzzles/${puzzleId}/cover/${imageId}`, {
    method: 'PUT',
  });
}

export function deleteImage(imageId) {
  return request(`/images/${imageId}`, { method: 'DELETE' });
}

// --- STATS ---
export function getStats() {
  return request('/stats');
}

// --- SAUVEGARDE & EXPORT ---
export const EXPORT_JSON_URL = '/api/backup/json';
export const EXPORT_DB_URL = '/api/backup/db';
export const EXPORT_ARCHIVE_URL = '/api/backup/archive';

export function importJson(file) {
  const formData = new FormData();
  formData.append('file', file);
  return request('/backup/import/json', {
    method: 'POST',
    body: formData,
  });
}

export function importArchive(file) {
  const formData = new FormData();
  formData.append('file', file);
  return request('/backup/import/archive', {
    method: 'POST',
    body: formData,
  });
}
