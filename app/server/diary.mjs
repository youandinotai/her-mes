/**
 * Soul Memory diary for the main studio agent.
 *
 * After each /api/chat run the agent reflects in its own diary. Two modes:
 *  - always: write an entry after every reflection.
 *  - meaningful: write only when something important happened (a fight, a
 *    confession, a promise). After three skipped reflections in a world an
 *    entry is written anyway, then the skip count resets.
 *
 * The reflection uses the same provider as the chat run (the main agent model,
 * including the Ollama cloud models in the SFW lane). The adult lane never
 * sends anything to a cloud model: the chat route already validates the
 * provider and every diary call re-checks assertLocalProvider. Fail closed: a
 * blocked or unreadable answer is never stored.
 */
import { guardAgeText, guardText } from './content.mjs';
import { assertLocalProvider, reasoningEffortField } from './localPolicy.mjs';
import { getDb, mutate, newId } from './store.mjs';
import { callProvider } from './agent.mjs';

export const DIARY_MODES = ['always', 'meaningful'];
export const SKIP_LIMIT = 3;
export const MAX_ENTRIES = 500;
const IMPORTANT_KINDS = new Set(['fight', 'confession', 'promise', 'other']);

export class DiaryError extends Error {
  constructor(message, status = 400, code = 'DIARY') {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function diaryStore(db) {
  if (!db.diary || typeof db.diary !== 'object' || Array.isArray(db.diary)) {
    db.diary = { mode: 'always', skips: {}, skipLanes: {}, entries: [] };
  }
  if (!DIARY_MODES.includes(db.diary.mode)) db.diary.mode = 'always';
  if (!db.diary.skips || typeof db.diary.skips !== 'object' || Array.isArray(db.diary.skips)) {
    db.diary.skips = {};
  }
  if (!db.diary.skipLanes || typeof db.diary.skipLanes !== 'object' || Array.isArray(db.diary.skipLanes)) {
    db.diary.skipLanes = {};
  }
  if (!Array.isArray(db.diary.entries)) db.diary.entries = [];
  return db.diary;
}

function clip(value, max) {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

/** The main agent's model for the lane: the active provider chosen in Setup. */
export function mainProvider(lane) {
  const db = getDb();
  const id = lane === 'nsfw' ? db.activeAdultProviderId : db.activeProviderId;
  const provider = db.providers.find((entry) => entry.id === id);
  if (!provider || !provider.model) return null;
  return { id: provider.id, label: provider.label, model: provider.model };
}

/**
 * Diary state for a session lane. A safe-lane session never sees adult-lane
 * entries or skips. Entries are newest first.
 */
export function diaryState(lane = 'sfw') {
  const db = getDb();
  const diary = diaryStore(db);
  const adult = lane === 'nsfw';
  const entries = diary.entries
    .filter((entry) => entry && (adult || entry.lane !== 'nsfw'))
    .slice()
    .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))
    .map((entry) => ({
      id: entry.id,
      worldId: entry.worldId,
      worldTitle: entry.worldTitle,
      lane: entry.lane === 'nsfw' ? 'nsfw' : 'sfw',
      createdAt: entry.createdAt,
      text: entry.text,
      trigger: entry.trigger,
      important: typeof entry.important === 'boolean' ? entry.important : null,
      kind: entry.kind || '',
      mode: entry.mode,
      model: entry.model,
      providerLabel: entry.providerLabel,
    }));
  const skips = Object.entries(diary.skips)
    .map(([worldId, count]) => {
      const world = db.worlds.find((entry) => entry.id === worldId);
      // A removed world keeps the lane that earned the skip count, so an adult
      // skip count never leaks into a safe-lane session.
      const lane = world
        ? (world.lane === 'nsfw' ? 'nsfw' : 'sfw')
        : (diary.skipLanes?.[worldId] === 'nsfw' ? 'nsfw' : 'sfw');
      return {
        worldId,
        worldTitle: world ? world.title : 'Removed world',
        lane,
        skips: Number(count) || 0,
      };
    })
    .filter((row) => row.skips > 0 && (adult || row.lane !== 'nsfw'));
  return {
    mode: diary.mode,
    skipLimit: SKIP_LIMIT,
    skips,
    entries,
    provider: mainProvider(lane === 'nsfw' ? 'nsfw' : 'sfw'),
  };
}

/** Change the diary mode. Changing the mode clears pending skip counts. */
export async function setDiaryMode(mode, lane = 'sfw') {
  const next = typeof mode === 'string' ? mode.trim() : '';
  if (!DIARY_MODES.includes(next)) {
    throw new DiaryError('Diary mode must be "always" or "meaningful".', 400, 'BAD_MODE');
  }
  await mutate((db) => {
    const diary = diaryStore(db);
    diary.mode = next;
    diary.skips = {};
    diary.skipLanes = {};
  });
  return diaryState(lane === 'nsfw' ? 'nsfw' : 'sfw');
}

/** Plain-text diary entry from a model answer: fences, quotes and long blanks removed. */
export function cleanEntry(raw) {
  let text = typeof raw === 'string' ? raw.trim() : '';
  text = text.replace(/^```[a-z]*\s*/i, '').replace(/```\s*$/, '').trim();
  if (text.length > 2 && ((text.startsWith('"') && text.endsWith('"')) || (text.startsWith('“') && text.endsWith('”')))) {
    text = text.slice(1, -1).trim();
  }
  return text.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').slice(0, 1200).trim();
}

/** Closed-question answer from the meaningful-only judge. Returns null when unreadable. */
export function parseDiaryVerdict(raw) {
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
  if (!parsed || typeof parsed !== 'object' || typeof parsed.important !== 'boolean') return null;
  const rawKind = typeof parsed.kind === 'string' ? parsed.kind.trim().toLowerCase() : '';
  const kind = parsed.important ? (IMPORTANT_KINDS.has(rawKind) ? rawKind : 'other') : 'none';
  return {
    important: parsed.important,
    kind,
    entry: parsed.important ? cleanEntry(parsed.entry || '') : '',
  };
}

function sessionNotes({ messages, reply, trace }) {
  const history = Array.isArray(messages)
    ? messages.filter((m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
    : [];
  const lastUser = [...history].reverse().find((m) => m.role === 'user');
  const steps = (Array.isArray(trace) ? trace : []).slice(0, 8).map((step) => {
    const tool = clip(String(step?.tool || ''), 60) || 'tool';
    const summary = clip(String(step?.summary || ''), 160);
    return `${tool}: ${step?.ok ? 'ok' : 'failed'} — ${summary}`;
  });
  return {
    asked: clip(lastUser?.content || '', 900),
    answered: clip(reply || '', 900),
    steps,
  };
}

const VOICE_RULES = [
  "You are Her-Me's, the studio agent, writing in your own private diary after a work session.",
  'Write in first person, warm and direct, as a partner who did the job.',
  'Use 2 to 4 short sentences about what happened, what it meant to you, and what you want next.',
  'Use only facts from the session notes. Never invent tool results.',
  'Never mention minors, under-21 ages, or explicit sexual content. Keep it suggestive at most.',
  'Plain text only: no markdown, no headings, no lists, no quotes around the entry.',
].join('\n');

const JUDGE_RULES = [
  "You are Her-Me's, the studio agent. After a work session you decide whether it deserves a diary entry.",
  'Something important means: a fight, a confession, a promise, a real turning point, a strong feeling, or a promise made to the user.',
  'Routine building with nothing emotional at stake is not important.',
  'Answer with strict JSON only, no markdown fences, no extra text:',
  '{"important": true or false, "kind": "fight" | "confession" | "promise" | "other" | "none", "entry": "2 to 4 short first-person sentences, plain text, only when important is true; otherwise an empty string"}',
  'The entry must use only facts from the session notes. Never mention minors, under-21 ages, or explicit sexual content.',
].join('\n');

function notesBlock(world, lane, notes) {
  return [
    `World: "${world.title}" (${world.genre || 'genre unset'}). Lane: ${lane === 'nsfw' ? 'adult 21+' : 'safe for work'}.`,
    `The user asked: ${notes.asked || '(no message)'}`,
    `You replied: ${notes.answered || '(no reply)'}`,
    notes.steps.length ? `Tool steps:\n- ${notes.steps.join('\n- ')}` : 'Tool steps: none',
  ].join('\n');
}

function writeMessages(world, lane, notes, reason) {
  return [
    { role: 'system', content: VOICE_RULES },
    { role: 'user', content: `${notesBlock(world, lane, notes)}\n\n${reason}\nWrite the diary entry now. Return only the diary text.` },
  ];
}

function judgeMessages(world, lane, notes) {
  return [
    { role: 'system', content: JUDGE_RULES },
    { role: 'user', content: `${notesBlock(world, lane, notes)}\n\nDecide now and reply with the JSON object only.` },
  ];
}

async function ask(provider, lane, messages) {
  assertLocalProvider(provider, lane, 'chat');
  const payload = await callProvider(
    provider,
    {
      model: provider.model,
      messages,
      temperature: 0.6,
      // A thinking model spends tokens before its answer; 1024 avoids empty replies.
      max_tokens: 1024,
      ...reasoningEffortField(provider),
      stream: false,
    },
    90000,
    lane,
  );
  const content = payload?.choices?.[0]?.message?.content;
  return typeof content === 'string' ? content.trim() : '';
}

/** The 21+ floor and the explicit-content guard apply to every stored entry. */
function blockedEntry(text, lane) {
  return Boolean(guardAgeText(text) || guardText(text, lane));
}

async function storeEntry({ provider, world, lane, mode, text, trigger, important, kind }) {
  if (blockedEntry(text, lane)) return { written: false, blocked: true, entry: null };
  const entry = {
    id: newId(),
    worldId: world.id,
    worldTitle: clip(world.title, 120),
    lane: lane === 'nsfw' ? 'nsfw' : 'sfw',
    createdAt: new Date().toISOString(),
    text,
    trigger,
    important,
    kind,
    mode,
    model: provider.model,
    providerLabel: clip(provider.label || '', 80),
  };
  await mutate((db) => {
    const diary = diaryStore(db);
    diary.entries.push(entry);
    if (diary.entries.length > MAX_ENTRIES) diary.entries = diary.entries.slice(-MAX_ENTRIES);
    if (trigger !== 'third-skip') diary.skips[world.id] = 0;
  });
  return { written: true, blocked: false, entry };
}

/**
 * Reflect on one agent run and maybe write a diary entry.
 *
 * Returns { written, entry, trigger, forced, skipped, skips, blocked, error }.
 * It never throws: a diary problem must not break a chat reply.
 */
export async function reflectOnRun({ provider, world, lane = 'sfw', messages = [], reply = '', trace = [] }) {
  if (!provider || !provider.model || !world) {
    return { written: false, error: 'No main agent model or world for the reflection.' };
  }
  const safeLane = lane === 'nsfw' ? 'nsfw' : 'sfw';
  const mode = diaryStore(getDb()).mode;
  const notes = sessionNotes({ messages, reply, trace });
  if (!notes.asked && !notes.answered) return { written: false, error: 'Nothing to reflect on.' };
  try {
    if (mode === 'always') {
      const raw = await ask(
        provider,
        safeLane,
        writeMessages(world, safeLane, notes, 'This runs in diary mode "always": every reflection gets an entry.'),
      );
      const text = cleanEntry(raw);
      if (!text) return { written: false, error: 'The model returned an empty diary entry.' };
      const saved = await storeEntry({ provider, world, lane: safeLane, mode, text, trigger: 'always', important: null, kind: '' });
      return { ...saved, trigger: 'always', forced: false, skipped: false };
    }

    const raw = await ask(provider, safeLane, judgeMessages(world, safeLane, notes));
    const verdict = parseDiaryVerdict(raw);
    if (!verdict) return { written: false, error: 'The diary judge did not answer with JSON.' };

    if (verdict.important) {
      let text = verdict.entry;
      if (!text) {
        const written = await ask(
          provider,
          safeLane,
          writeMessages(world, safeLane, notes, `This session mattered (${verdict.kind}). Write the entry about it.`),
        );
        text = cleanEntry(written);
      }
      if (!text) return { written: false, error: 'The model returned an empty diary entry.' };
      const saved = await storeEntry({
        provider,
        world,
        lane: safeLane,
        mode,
        text,
        trigger: 'important',
        important: true,
        kind: verdict.kind,
      });
      return { ...saved, trigger: 'important', forced: false, skipped: false, skips: 0 };
    }

    // Not important: count the quiet run. The third quiet run writes an entry anyway.
    let forced = false;
    let skipsAfter = 0;
    await mutate((db) => {
      const diary = diaryStore(db);
      const next = (Number(diary.skips[world.id]) || 0) + 1;
      diary.skipLanes[world.id] = safeLane;
      if (next >= SKIP_LIMIT) {
        diary.skips[world.id] = 0;
        forced = true;
        skipsAfter = 0;
      } else {
        diary.skips[world.id] = next;
        skipsAfter = next;
      }
    });
    if (!forced) {
      return { written: false, skipped: true, forced: false, skips: skipsAfter, important: false, entry: null };
    }
    const rawEntry = await ask(
      provider,
      safeLane,
      writeMessages(
        world,
        safeLane,
        notes,
        'Nothing important happened for three sessions in a row, so this entry is written because of the third skip. Note the quiet stretch and what you are looking after.',
      ),
    );
    const text = cleanEntry(rawEntry);
    if (!text) {
      // Keep the counter one short so the next quiet run tries the entry again.
      await mutate((db) => {
        const diary = diaryStore(db);
        diary.skips[world.id] = SKIP_LIMIT - 1;
        diary.skipLanes[world.id] = safeLane;
      });
      return { written: false, error: 'The model returned an empty diary entry.', forced: false };
    }
    const saved = await storeEntry({
      provider,
      world,
      lane: safeLane,
      mode,
      text,
      trigger: 'third-skip',
      important: false,
      kind: 'none',
    });
    return { ...saved, trigger: 'third-skip', forced: true, skipped: false, skips: 0 };
  } catch (error) {
    return { written: false, error: error?.message || 'The diary reflection failed.' };
  }
}
