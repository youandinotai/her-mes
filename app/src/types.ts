export type Lane = 'sfw' | 'nsfw';
export type Tab = 'studio' | 'her' | 'world' | 'game' | 'node' | 'settings';
export type Shape = 'box' | 'sphere' | 'cylinder' | 'torus' | 'cone' | 'plane';
export type LoreKind = 'lore' | 'faction' | 'location' | 'item' | 'event';
export type QuestStatus = 'idea' | 'active' | 'done';
export type NarrationEntityKind = 'lore' | 'characters' | 'quests';

export interface NarrationVoice {
  id: 'af_heart' | 'af_bella';
  label: string;
  language: 'en-us';
  gender: 'female';
}

export interface NarrationResult {
  audioBase64: string;
  mime: 'audio/wav';
  voiceId: NarrationVoice['id'];
}

export interface Me {
  verified: boolean;
  age: number | null;
  lane: Lane;
  nsfwUnlocked: boolean;
  minAge: number;
  admin: boolean;
  plan: 'admin' | 'preview';
}

export interface World {
  id: string;
  title: string;
  logline: string;
  genre: string;
  lane: Lane;
  providerId?: string | null;
  model?: string;
  dynamics?: string[];
  vibes?: string[];
  designDoc: string;
  createdAt: string;
  updatedAt: string;
}

export interface WorldCreationInput {
  title: string;
  logline: string;
  genre: string;
  lane: Lane;
  providerId?: string | null;
  model?: string;
  dynamics?: string[];
  vibes?: string[];
}

export type LocationMediaMime = 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif' | 'video/mp4';

export interface LocationMediaItem {
  file: string;
  mime: LocationMediaMime;
  bytes: number;
  sha256: string;
  alt: string;
  url: string;
}

export interface LocationMedia {
  setId: string;
  sourceNote: string;
  createdAt: string;
  motion: LocationMediaItem & { mime: 'image/gif' | 'video/mp4' };
  stills: [LocationMediaItem, LocationMediaItem, LocationMediaItem];
}

export interface LocationMediaUploadItem {
  name: string;
  mime: LocationMediaMime;
  dataBase64: string;
  alt: string;
}

export interface LocationMediaUpload {
  sourceNote: string;
  motion: LocationMediaUploadItem & { mime: 'image/gif' | 'video/mp4' };
  stills: [LocationMediaUploadItem, LocationMediaUploadItem, LocationMediaUploadItem];
}

export interface LoreEntry {
  id: string;
  worldId: string;
  kind: LoreKind;
  title: string;
  body: string;
  tags: string[];
  media?: LocationMedia;
  createdAt: string;
}

export interface Character {
  id: string;
  worldId: string;
  name: string;
  age: number;
  role: string;
  summary: string;
  traits: string[];
  color: string;
  status?: CharacterStatus;
  createdAt: string;
}

export interface Quest {
  id: string;
  worldId: string;
  title: string;
  act: string;
  objective: string;
  steps: string[];
  reward: string;
  status: QuestStatus;
  createdAt: string;
}

export interface SceneObject {
  id: string;
  worldId: string;
  name: string;
  shape: Shape;
  color: string;
  position: [number, number, number];
  rotation: [number, number, number];
  scale: number;
  note: string;
  createdAt: string;
}

export interface Bundle {
  world: World;
  lore: LoreEntry[];
  characters: Character[];
  quests: Quest[];
  objects: SceneObject[];
}

export interface Provider {
  id: string;
  label: string;
  baseUrl: string;
  model: string;
  kind: 'openai' | 'ollama';
  hasKey: boolean;
  execution: 'local' | 'hosted';
  allowedLanes: Lane[];
  reasoningEffort: string;
  active: boolean;
  activeAdult: boolean;
}

export interface TraceStep {
  tool: string;
  ok: boolean;
  summary: string;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  trace?: TraceStep[];
  error?: boolean;
  /** Context sent from the context widget with this message. */
  context?: string;
}

export interface CharacterStatus {
  distance?: string;
  subtext?: string;
  breathing?: number;
  favorability?: number;
  favorabilityReason?: string;
  balance?: { amount?: number; currency?: string; note?: string };
  memo?: string;
  vibe?: string;
  innerThought?: string;
  pulse?: number;
  relationship?: string;
  items?: string[];
  rumor?: string;
  updatedAt?: string;
}

export interface ChatResult {
  reply: string;
  trace: TraceStep[];
  bundle: Bundle;
  actions?: AgentAction[];
  provider?: { label: string; model: string };
}

export type AgentAction = {
  type: 'open_tab';
  tab: Tab;
  settingsView?: 'providers' | 'llm' | 'tools' | 'memory' | 'gate';
};

export interface StudioArtifact {
  name: string;
  kind: string;
  bytes: number;
  url: string;
  sha256: string;
  format?: string;
  pending?: boolean;
}

export interface StudioJob {
  id: string;
  kind: 'scene_glb' | 'avatar_glb' | 'render_still' | 'turntable' | 'vrm' | 'motion_glb';
  status: 'queued' | 'running' | 'done' | 'failed';
  progress: number;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  error: string | null;
  logs: string[];
  artifacts: StudioArtifact[];
  options?: { mode?: 'card' | 'motion'; chunkFrames?: 128; device?: 'cuda' | 'cpu' };
  motion?: {
    decodedFrames: number;
    processedFrames: number;
    chunkFrames: 128;
    dinoBatchSize: 1;
    chunks: number;
    rig: 'Bear';
    stitched: false;
  };
}

export interface ConvertOutput {
  name: string;
  kind: string;
  mime: string;
  bytes: number;
  url: string;
  sha256: string;
}

export interface ConvertResult {
  input: { name: string; kind: string; bytes: number };
  outputs: ConvertOutput[];
  notes: string[];
  world: {
    title?: string;
    lane?: string;
    logline?: string;
    genre?: string;
    designDoc?: string;
    lore?: unknown[];
    objects?: unknown[];
  } | null;
}

export interface MotionConvertResult {
  job: StudioJob;
}

export interface StudioNodeHealth {
  up: boolean;
  url: string;
  error?: string;
  version?: string;
  python?: string;
  generator?: string;
  vrm?: string;
  blender?: { found: boolean; path: string; version: string };
  ffmpeg?: { found: boolean; path: string };
  ollama?: { reachable: boolean; url: string; models: string[] };
  gpu?: string[];
  mannequin?: {
    ready: boolean;
    lods: number;
    triangles?: number[];
    license?: string;
    error?: string;
  };
  artifacts?: number;
}

export interface JudgeVerdict {
  verdict: 'clear' | 'flag' | 'uncertain';
  minors_suspected: boolean;
  apparent_min_age: number | null;
  sexual_content: string;
  gore: boolean;
  confidence: number;
  reason: string;
}

export interface JudgeResult {
  provider: string;
  model: string;
  verdict: JudgeVerdict;
}

export interface StudioAsset {
  id: string;
  name: string;
  mime: string;
  bytes: number;
  source: string;
  /** Clean-lane assets may include a prompt; adult assets expose only its digest. */
  prompt?: string;
  promptSha256?: string;
  lane: Lane;
  createdAt: string;
  status: 'clear' | 'held' | 'quarantined';
  verdict: {
    status: 'clear' | 'held' | 'quarantined';
    reason: string;
    decidedAt: string;
    primary: JudgeResult | null;
    mediator: JudgeResult | null;
  };
  viewUrl: string | null;
  downloadUrl: string | null;
}

export interface StudioSettings {
  judgePrimaryId: string;
  judgeMediatorId: string;
  adultProviderId: string;
  adultProvider: { id: string; label: string; model: string } | null;
  localModelsUrl: string;
  image: {
    baseUrl: string;
    model: string;
    hasKey: boolean;
    execution: 'local' | 'hosted';
    allowedLanes: Lane[];
  };
  candidates: Array<{ id: string; label: string; model: string; local?: boolean }>;
  retentionDays: number;
}

export interface LocalOllamaModel {
  name: string;
  size: number;
  family: string;
  parameterSize: string;
  vision: boolean;
  tools: boolean;
}

export interface LocalModelsResult {
  reachable: boolean;
  url: string;
  error?: string;
  models: LocalOllamaModel[];
  skipped?: { cloud: number; unusable: number };
}

export interface AuditVerifyResult {
  ok: boolean;
  entries: number;
  lastHash: string;
  brokenAt: number | null;
  reason?: string;
}

export interface StudioHealth {
  node: StudioNodeHealth;
  jobs: StudioJob[];
  settings: StudioSettings;
  summary: { total: number; clear: number; held: number; quarantined: number };
}

export type DiaryMode = 'always' | 'meaningful';

export interface DiaryEntry {
  id: string;
  worldId: string;
  worldTitle: string;
  lane: Lane;
  createdAt: string;
  text: string;
  trigger: 'always' | 'important' | 'third-skip';
  important: boolean | null;
  kind: string;
  mode: DiaryMode;
  model: string;
  providerLabel: string;
}

export interface DiarySkip {
  worldId: string;
  worldTitle: string;
  lane: Lane;
  skips: number;
}

export interface DiaryState {
  mode: DiaryMode;
  skipLimit: number;
  skips: DiarySkip[];
  entries: DiaryEntry[];
  provider: { id: string; label: string; model: string } | null;
}

export type FactKind = 'preference' | 'boundary' | 'promise' | 'memory' | 'other';

export interface MemoryFact {
  id: string;
  text: string;
  kind: FactKind;
  lane: Lane;
  worldId: string;
  worldTitle: string;
  createdAt: string;
}

export interface StoryMilestone {
  id: string;
  kind: 'first-day' | 'first-photo' | 'important' | 'today';
  date: string;
  label: string;
  detail: string;
  current: boolean;
}

export interface StoryState {
  facts: MemoryFact[];
  milestones: StoryMilestone[];
  togetherSince: string | null;
  daysTogether: number;
  stock: { pexels: boolean; unsplash: boolean };
}

export interface BackdropPhoto {
  id: string;
  provider: 'pexels' | 'unsplash';
  alt: string;
  width: number;
  height: number;
  thumbUrl: string;
  imageUrl: string;
  photographer: string;
  photographerUrl: string;
  pageUrl: string;
  accent: string;
}

export interface BackdropResult {
  provider: 'pexels' | 'unsplash';
  query: string;
  photos: BackdropPhoto[];
}

export interface EditorPreviewEditor {
  id: string;
  label: string;
  summary: string;
  fileName: string;
  steps: string[];
}

export interface EditorPreviewEditorsResult {
  editors: EditorPreviewEditor[];
  pollMs: number;
  ttlMs: number;
  maxFrameBytes: number;
}

export interface EditorPreviewSession {
  code: string;
  editor: string;
  createdAt: string;
  expiresAt: string;
  frames: number;
  lastSeenAt: string | null;
  width: number;
  height: number;
}
