/**
 * Soul Memory: what she remembers about you, and the "Our story" milestones.
 *
 * After each chat run the main studio agent keeps a small list of lasting facts
 * about the user (likes, limits, promises, things to remember). The facts come
 * from the same provider that served the chat run, so the seeded Ollama cloud
 * models write the safe-lane memory. The adult lane never sends anything to a
 * cloud model: every memory call re-checks assertLocalProvider. Fail closed: a
 * blocked or unreadable answer is never stored, and a memory problem never
 * breaks a chat reply.
 *
 * The story page also shows milestones built from real data: the first day, the
 * first photo from her, important Soul Memory diary moments, and today.
 */
import { guardAgeText, guardText } from './content.mjs';
import { assertLocalProvider, reasoningEffortField } from './localPolicy.mjs';
import { getDb, mutate, newId } from './store.mjs';
import { callProvider } from './agent.mjs';

export const FACT_KINDS = ['preference', 'boundary', 'promise', 'memory', 'other'];
export const MAX_FACTS = 200;
export const MAX_FACT_LENGTH = 160;
export const MAX_FACTS_PER_RUN = 3;
export const MAX_MOMENT_MILESTONES = 9;

const KIND_MILESTONE_LABEL = {
  fight: 'A fight',
  confession: 'A confession',
  promise: 'A promise',
  other: 'A turning point',
};

export class MemoryError extends Error {
  constructor(message, status = 400, code = 'MEMORY') {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function memoryStore(db) {
  if (!db.memory || typeof db.memory !== 'object' || Array.isArray(db.memory)) {
    db.memory = { facts: [] };
  }
  if (!Array.isArray(db.memory.facts)) db.memory.facts = [];
  return db.memory;
}

function clip(value, max) {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

function safeLaneOf(lane) {
  return lane === 'nsfw' ? 'nsfw' : 'sfw';
}

function normalizeFactText(text) {
  return text
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .replace(/[^\p{L}\p{N} ]+/gu, '')
    .trim();
}

/** Public view of a stored fact. Never includes anything outside the shape below. */
function publicFact(fact) {
  return {
    id: fact.id,
    text: fact.text,
    kind: FACT_KINDS.includes(fact.kind) ? fact.kind : 'other',
    lane: fact.lane === 'nsfw' ? 'nsfw' : 'sfw',
    worldId: fact.worldId || '',
    worldTitle: fact.worldTitle || '',
    createdAt: fact.createdAt,
  };
}

/**
 * A stored fact that a session in this lane may see. A safe-lane session never
 * sees adult-lane facts.
 */
function visibleFact(fact, adult) {
  return Boolean(
    fact
      && typeof fact === 'object'
      && typeof fact.text === 'string'
      && fact.text.trim()
      && (adult || fact.lane !== 'nsfw'),
  );
}

function dayNumber(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(typeof iso === 'string' ? iso : '');
  if (!m) return null;
  const ms = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return Number.isFinite(ms) ? ms : null;
}

function earliest(values) {
  let best = '';
  for (const value of values) {
    if (typeof value !== 'string' || !value) continue;
    if (!best || value < best) best = value;
  }
  return best;
}

/**
 * Story state for one session lane. Entries and facts from the adult lane are
 * hidden from safe sessions.
 */
export function storyState(lane = 'sfw') {
  const db = getDb();
  const adult = lane === 'nsfw';
  const facts = memoryStore(db).facts
    .filter((fact) => visibleFact(fact, adult))
    .slice()
    .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))
    .map(publicFact);

  const worlds = (db.worlds || [])
    .filter((world) => world && (adult || world.lane !== 'nsfw'))
    .slice()
    .sort((a, b) => (a.createdAt < b.createdAt ? -1 : 1));
  const entries = (Array.isArray(db.diary?.entries) ? db.diary.entries : [])
    .filter((entry) => entry && typeof entry.text === 'string' && (adult || entry.lane !== 'nsfw'))
    .slice()
    .sort((a, b) => (a.createdAt < b.createdAt ? -1 : 1));
  const assets = (db.assets || [])
    .filter((asset) => asset && asset.createdAt && (adult || asset.lane !== 'nsfw'))
    .slice()
    .sort((a, b) => (a.createdAt < b.createdAt ? -1 : 1));

  const firstWorld = worlds[0] || null;
  const firstAsset = assets.find((asset) => asset.source !== 'upload') || null;
  const firstDay = earliest([
    firstWorld?.createdAt || '',
    firstAsset?.createdAt || '',
    facts.length ? facts[facts.length - 1].createdAt : '',
    entries[0]?.createdAt || '',
  ]);

  const milestones = [];
  if (firstDay) {
    milestones.push({
      id: 'first-day',
      kind: 'first-day',
      date: firstDay,
      label: 'Your first day',
      detail: firstWorld ? firstWorld.title : '',
      current: false,
    });
  }
  if (firstAsset) {
    milestones.push({
      id: 'first-photo',
      kind: 'first-photo',
      date: firstAsset.createdAt,
      label: 'The first photo from her',
      detail: '',
      current: false,
    });
  }
  const moments = entries
    .filter((entry) => entry.trigger === 'important')
    .slice(-MAX_MOMENT_MILESTONES);
  for (const entry of moments) {
    milestones.push({
      id: entry.id,
      kind: 'important',
      date: entry.createdAt,
      label: KIND_MILESTONE_LABEL[entry.kind] || KIND_MILESTONE_LABEL.other,
      detail: entry.text,
      current: false,
    });
  }
  milestones.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));

  const startMs = dayNumber(firstDay);
  const todayMs = dayNumber(new Date().toISOString());
  const daysTogether = startMs && todayMs ? Math.max(1, Math.round((todayMs - startMs) / 86400000) + 1) : 1;
  milestones.push({
    id: 'today',
    kind: 'today',
    date: new Date().toISOString(),
    label: daysTogether > 1 ? `Today · day ${daysTogether} together` : 'Today · day 1 together',
    detail: '',
    current: true,
  });

  return {
    facts,
    milestones,
    togetherSince: firstDay || null,
    daysTogether,
  };
}

function factMessages({ world, lane, said, replied, known }) {
  const system = [
    "You are Her-Me's, the studio agent. After a chat you keep a short list of what you remember about the user.",
    'Keep only lasting facts about the USER (not the fictional world, not the assistant): preferences, limits, likes, dislikes, promises the user made, or things the user asked you to remember.',
    'Never keep secrets such as passwords, API keys, card numbers, home addresses or phone numbers. Never keep anything about minors or under-21 ages.',
    'In the safe lane keep every fact non-explicit. In the adult lane an intimate preference is allowed in plain, non-graphic words.',
    'The user is a man. Write each fact as one short sentence in the third person about the user, starting with "He". Good: "He likes quiet mornings." or "He asked me to remind him about the gym."',
    'Do not repeat a fact that is already remembered.',
    'If the message holds no lasting fact, return an empty list.',
    'Answer with strict JSON only, no markdown fences, no extra text:',
    '{"facts": [{"text": "...", "kind": "preference" | "boundary" | "promise" | "memory" | "other"}]}',
  ].join('\n');
  const knownList = known.length ? known.map((text) => `- ${text}`).join('\n') : '(none yet)';
  const user = [
    `World: "${world.title}" (${world.genre || 'genre unset'}). Lane: ${lane === 'nsfw' ? 'adult 21+' : 'safe for work'}.`,
    `Already remembered:\n${knownList}`,
    `The user said: ${said}`,
    replied ? `You replied: ${replied}` : '',
    'Return the JSON object now.',
  ].filter(Boolean).join('\n');
  return [
    { role: 'system', content: system },
    { role: 'user', content: user },
  ];
}

/** Closed-question answer from the memory keeper. Returns null when unreadable. */
export function parseFactsReply(raw) {
  const text = typeof raw === 'string' ? raw.trim() : '';
  if (!text) return null;
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start === -1 || end <= start) return null;
  let parsed;
  try {
    parsed = JSON.parse(text.slice(start, end + 1));
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.facts)) return null;
  const facts = [];
  for (const item of parsed.facts.slice(0, 8)) {
    const rawText = typeof item === 'string' ? item : item?.text;
    const textValue = typeof rawText === 'string'
      ? rawText.replace(/\s+/g, ' ').trim().slice(0, MAX_FACT_LENGTH).trim()
      : '';
    if (textValue.length < 4) continue;
    const rawKind = typeof item?.kind === 'string' ? item.kind.trim().toLowerCase() : '';
    facts.push({ text: textValue, kind: FACT_KINDS.includes(rawKind) ? rawKind : 'other' });
  }
  return facts.slice(0, MAX_FACTS_PER_RUN);
}

/** Long token-like strings look like secrets; they are never stored as facts. */
function looksSecret(text) {
  return /\b(?:sk-[A-Za-z0-9_-]{12,}|ghp_[A-Za-z0-9]{20,}|[A-Za-z0-9_-]{32,})\b/.test(text);
}

function blockedFact(text, lane) {
  return Boolean(guardAgeText(text) || guardText(text, lane) || looksSecret(text));
}

async function ask(provider, lane, messages) {
  assertLocalProvider(provider, lane, 'chat');
  const payload = await callProvider(
    provider,
    {
      model: provider.model,
      messages,
      temperature: 0.2,
      max_tokens: 600,
      ...reasoningEffortField(provider),
      stream: false,
    },
    60000,
    lane,
  );
  const content = payload?.choices?.[0]?.message?.content;
  return typeof content === 'string' ? content.trim() : '';
}

/**
 * Learn lasting facts about the user from one agent run.
 *
 * Returns { learned, facts, error? }. It never throws: a memory problem must
 * not break a chat reply.
 */
export async function learnFromRun({ provider, world, lane = 'sfw', messages = [], reply = '' }) {
  if (!provider || !provider.model || !world) {
    return { learned: 0, facts: [], error: 'No main agent model or world for the memory run.' };
  }
  const safeLane = safeLaneOf(lane);
  const history = Array.isArray(messages)
    ? messages.filter((m) => m && m.role === 'user' && typeof m.content === 'string')
    : [];
  const lastUser = history.length ? history[history.length - 1] : null;
  const said = clip(lastUser?.content || '', 1200);
  if (!said) return { learned: 0, facts: [], error: 'Nothing to remember.' };

  const db = getDb();
  const adult = safeLane === 'nsfw';
  const existing = memoryStore(db).facts.filter((fact) => visibleFact(fact, adult));
  const knownTexts = existing.slice(-40).map((fact) => fact.text);
  const knownKeys = new Set(existing.map((fact) => normalizeFactText(fact.text)));

  try {
    const raw = await ask(
      provider,
      safeLane,
      factMessages({ world, lane: safeLane, said, replied: clip(reply, 500), known: knownTexts }),
    );
    const parsed = parseFactsReply(raw);
    if (!parsed) return { learned: 0, facts: [], error: 'The memory answer was not readable JSON.' };

    const fresh = [];
    for (const fact of parsed) {
      if (blockedFact(fact.text, safeLane)) continue;
      const key = normalizeFactText(fact.text);
      if (!key || knownKeys.has(key)) continue;
      knownKeys.add(key);
      fresh.push(fact);
    }
    if (!fresh.length) return { learned: 0, facts: [] };

    const stored = [];
    await mutate((store) => {
      const memory = memoryStore(store);
      for (const fact of fresh) {
        const record = {
          id: newId(),
          lane: safeLane,
          worldId: world.id,
          worldTitle: clip(world.title, 120),
          text: fact.text,
          kind: fact.kind,
          createdAt: new Date().toISOString(),
        };
        memory.facts.push(record);
        stored.push(publicFact(record));
      }
      if (memory.facts.length > MAX_FACTS) memory.facts = memory.facts.slice(-MAX_FACTS);
    });
    return { learned: stored.length, facts: stored };
  } catch (error) {
    return { learned: 0, facts: [], error: error?.message || 'The memory run failed.' };
  }
}

/** Forget one remembered fact. A safe session cannot forget an adult-lane fact. */
export async function forgetFact(id, lane = 'sfw') {
  const factId = typeof id === 'string' ? id.trim() : '';
  if (!factId) throw new MemoryError('A fact id is required.', 400, 'BAD_FACT');
  const safeLane = safeLaneOf(lane);
  const adult = safeLane === 'nsfw';
  let removed = false;
  await mutate((db) => {
    const memory = memoryStore(db);
    const before = memory.facts.length;
    memory.facts = memory.facts.filter((fact) => !(fact && fact.id === factId && (adult || fact.lane !== 'nsfw')));
    removed = memory.facts.length < before;
  });
  if (!removed) throw new MemoryError('Fact not found.', 404, 'NOT_FOUND');
  return storyState(safeLane);
}
