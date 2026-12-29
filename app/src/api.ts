import type {
  AuditVerifyResult,
  BackdropResult,
  Bundle,
  ChatResult,
  ConvertResult,
  Character,
  DiaryMode,
  DiaryState,
  EditorPreviewEditorsResult,
  EditorPreviewSession,
  Lane,
  StoryState,
  LocalModelsResult,
  LocationMediaUpload,
  LoreEntry,
  Me,
  MotionConvertResult,
  NarrationEntityKind,
  NarrationResult,
  NarrationVoice,
  Provider,
  Quest,
  SceneObject,
  StudioAsset,
  StudioHealth,
  StudioJob,
  StudioSettings,
  World,
  WorldCreationInput,
} from './types';

export class ApiError extends Error {
  status: number;
  code?: string;

  constructor(message: string, status: number, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers: Record<string, string> = { ...(init.headers as Record<string, string> | undefined) };
  if (init.body) headers['Content-Type'] = 'application/json';
  const response = await fetch(path, { credentials: 'same-origin', ...init, headers });
  const raw = await response.text();
  let data: unknown = null;
  try {
    data = raw ? JSON.parse(raw) : null;
  } catch {
    data = raw;
  }
  if (!response.ok) {
    const body = data as { error?: string; code?: string } | null;
    throw new ApiError(body?.error || `Request failed (${response.status})`, response.status, body?.code);
  }
  return data as T;
}

const post = (body: unknown) => ({ method: 'POST', body: JSON.stringify(body) });
const patch = (body: unknown) => ({ method: 'PATCH', body: JSON.stringify(body) });

export type EditorPreviewFrameResult =
  | { kind: 'frame'; blob: Blob; frames: number }
  | { kind: 'empty' }
  | { kind: 'ended'; status: number }
  | { kind: 'error'; status: number };

/** Polls the newest adapter frame. 204 means the adapter has not sent one yet. */
export async function fetchEditorPreviewFrame(code: string): Promise<EditorPreviewFrameResult> {
  const response = await fetch(`/api/editor-preview/frame?code=${encodeURIComponent(code)}`, {
    credentials: 'same-origin',
    cache: 'no-store',
  });
  if (response.status === 204) return { kind: 'empty' };
  if (response.ok) {
    const blob = await response.blob();
    return { kind: 'frame', blob, frames: Number(response.headers.get('X-Editor-Preview-Frame') || '0') };
  }
  if (response.status === 404 || response.status === 410) return { kind: 'ended', status: response.status };
  return { kind: 'error', status: response.status };
}

export type EntityKind = 'lore' | 'characters' | 'quests' | 'objects';

export const api = {
  me: () => request<Me>('/api/me'),
  verify: (dob: string) => request<Me>('/api/session', post({ dob, lane: 'nsfw' })),
  setLane: (lane: Lane) => request<Me>('/api/lane', post({ lane })),
  logout: () => request<{ ok: boolean }>('/api/logout', { method: 'POST' }),
  adminLogin: (account: string, pin: string) =>
    request<Me>('/api/admin/login', post({ account, pin })),
  adminLock: () => request<Me>('/api/admin/lock', { method: 'POST' }),

  worlds: () => request<{ worlds: World[] }>('/api/worlds'),
  world: (id: string) => request<{ bundle: Bundle }>(`/api/worlds/${id}`),
  importWorld: (body: { bundle?: unknown; text?: string; title?: string }) =>
    request<{ bundle: Bundle }>('/api/worlds/import', post(body)),
  createWorld: (body: WorldCreationInput) =>
    request<{ world: World; bundle: Bundle }>('/api/worlds', post(body)),
  patchWorld: (id: string, body: Partial<Pick<World, 'title' | 'logline' | 'genre'>>) =>
    request<{ world: World }>(`/api/worlds/${id}`, patch(body)),
  deleteWorld: (id: string) => request<{ ok: boolean }>(`/api/worlds/${id}`, { method: 'DELETE' }),

  addEntity: <T extends LoreEntry | Character | Quest | SceneObject>(
    kind: EntityKind,
    worldId: string,
    body: unknown,
  ) => request<{ item: T; bundle: Bundle }>(`/api/worlds/${worldId}/${kind}`, post(body)),
  patchEntity: <T extends LoreEntry | Character | Quest | SceneObject>(
    kind: EntityKind,
    id: string,
    body: unknown,
  ) => request<{ item: T; bundle: Bundle }>(`/api/${kind}/${id}`, patch(body)),
  deleteEntity: (kind: EntityKind, id: string) =>
    request<{ ok: boolean; bundle: Bundle }>(`/api/${kind}/${id}`, { method: 'DELETE' }),
  replaceLocationMedia: (id: string, body: LocationMediaUpload) =>
    request<{ item: LoreEntry; bundle: Bundle }>(`/api/lore/${id}/media`, {
      method: 'PUT',
      body: JSON.stringify(body),
    }),

  narrationVoices: () => request<{ voices: NarrationVoice[] }>('/api/narration/voices'),
  narrate: (body: {
    worldId: string;
    entityKind?: NarrationEntityKind;
    entityId?: string;
    text?: string;
    voiceId: NarrationVoice['id'];
  }) => request<NarrationResult>('/api/narration', post(body)),

  providers: () =>
    request<{ providers: Provider[]; activeProviderId: string | null; activeAdultProviderId: string | null }>(
      '/api/providers',
    ),
  addProvider: (body: Partial<Provider> & { apiKey?: string }) =>
    request<{ provider: Provider }>('/api/providers', post(body)),
  patchProvider: (id: string, body: Partial<Provider> & { apiKey?: string | null }) =>
    request<{ provider: Provider }>(`/api/providers/${id}`, patch(body)),
  deleteProvider: (id: string) => request<{ ok: boolean }>(`/api/providers/${id}`, { method: 'DELETE' }),
  activateProvider: (id: string, lane: Lane = 'sfw') =>
    request<{ activeProviderId: string | null; activeAdultProviderId: string | null }>(
      `/api/providers/${id}/activate`,
      post({ lane }),
    ),
  testProvider: (id: string, lane?: Lane) =>
    request<{ ok: boolean; models: string[] }>(`/api/providers/${id}/test`, {
      method: 'POST',
      ...(lane ? { body: JSON.stringify({ lane }) } : {}),
    }),

  chat: (
    worldId: string,
    messages: Array<{ role: 'user' | 'assistant'; content: string }>,
    context: string,
    signal: AbortSignal,
  ) =>
    request<ChatResult>('/api/chat', {
      ...post({ worldId, messages, ...(context ? { context } : {}) }),
      signal,
    }),

  studioHealth: () => request<StudioHealth>('/api/studio/health'),
  studioJobs: () => request<{ jobs: StudioJob[] }>('/api/studio/jobs'),
  studioJob: (id: string) => request<{ job: StudioJob }>(`/api/studio/jobs/${id}`),
  studioCreateJob: (worldId: string, kind: Exclude<StudioJob['kind'], 'motion_glb'>, options: Record<string, unknown> = {}) =>
    request<{ job: StudioJob }>('/api/studio/jobs', post({ worldId, kind, options })),
  releaseMotionJob: (id: string) =>
    request<{ job: StudioJob }>(`/api/studio/jobs/${id}/release`, post({})),
  studioSettings: () => request<StudioSettings>('/api/studio/settings'),
  saveStudioSettings: (body: Record<string, unknown>) =>
    request<StudioSettings>('/api/studio/settings', post(body)),
  localModels: (refresh = false) =>
    request<LocalModelsResult>(`/api/studio/local-models${refresh ? '?refresh=1' : ''}`),
  setLocalVisionJudge: (model: string) =>
    request<{ ok: boolean; settings: StudioSettings }>('/api/studio/local-judge', post({ model })),
  verifyAudit: () => request<AuditVerifyResult>('/api/audit/verify'),
  diary: () => request<DiaryState>('/api/agent/diary'),
  setDiaryMode: (mode: DiaryMode) => request<DiaryState>('/api/agent/diary/mode', post({ mode })),
  story: () => request<StoryState>('/api/agent/story'),
  forgetFact: (id: string) =>
    request<StoryState>(`/api/agent/story/facts/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  backdrops: (query: string, orientation = 'landscape') =>
    request<BackdropResult>(`/api/backdrops?q=${encodeURIComponent(query)}&orientation=${encodeURIComponent(orientation)}`),
  editorPreviewEditors: () => request<EditorPreviewEditorsResult>('/api/editor-preview/editors'),
  editorPreviewStart: (editor: string) =>
    request<{ session: EditorPreviewSession }>('/api/editor-preview/start', post({ editor })),
  editorPreviewStop: (code: string) =>
    request<{ ok: boolean }>('/api/editor-preview/stop', post({ code })),
  editorPreviewStatus: (code: string) =>
    request<{ session: EditorPreviewSession }>(`/api/editor-preview/status?code=${encodeURIComponent(code)}`),
  editorPreviewAdapterUrl: (editor: string) => `/api/editor-preview/adapters/${encodeURIComponent(editor)}`,
  generateImage: (worldId: string, prompt: string, aspectRatio: string) =>
    request<{ asset: StudioAsset }>('/api/images/generate', post({ worldId, prompt, aspectRatio })),
  assets: () =>
    request<{
      assets: StudioAsset[];
      summary: { total: number; clear: number; held: number; quarantined: number };
    }>('/api/assets'),
  uploadAsset: (body: { name: string; mime: string; dataBase64: string }) =>
    request<{ asset: StudioAsset }>('/api/assets/upload', post(body)),
  convertFile: (body: {
    name: string;
    mime: string;
    dataBase64: string;
    title?: string;
    provenance?: string;
    license?: string;
    tags?: string[];
    mode?: 'card' | 'motion';
    chunkFrames?: 128;
    device?: 'cuda' | 'cpu';
  }) =>
    request<ConvertResult | MotionConvertResult>('/api/convert', post(body)),
};
