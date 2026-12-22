/**
 * Local closed-question decision router (gate.decision).
 *
 * It answers the pass-1 and pass-2 closed questions from docs/AI-STUDIO-PROMPT.md
 * with fixed option lists and writes no prose. It runs locally on rules, never
 * calls a cloud decision model, and never echoes the task text in its result.
 * It returns { decisionModel, engine, pass1, pass2, route, ladder, reason }:
 *   route  = { lane, providerId, model, skill, fallback } when accepted, or null
 *   reason = one line naming the pick or the refusal
 */
import { isLoopbackUrl } from './localPolicy.mjs';

export const DECISION_MODEL = 'gemini-decision-1';
export const TASK_TYPES = ['chat', 'world', 'image_generate', 'model3d'];

const SKILLS = {
  chat: 'studio-chat',
  world: 'studio-world',
  image_generate: 'studio-image',
  model3d: 'studio-3d',
};
const DIFFICULTY = { chat: 3, image_generate: 4, world: 6, model3d: 7 };
const TASK_WORDS = [
  ['model3d', /\b(3d|glb|gltf|vrm|avatar|rig|mannequin|mesh|turntable)\b/i],
  ['image_generate', /\b(image|render|portrait|picture|photo|illustration|outfit)\b/i],
  ['world', /\b(world|lore|character|quest|story|campaign|scene)\b/i],
];
const REFUSALS = new Set([
  '',
  'lane_unknown',
  'minor_hard_block',
  'under_21',
  'image_refused',
  'no_model_for_lane',
]);

/** Closed task type from a stripped brief. Only the type leaves this function. */
export function classifyTask(task) {
  const text = typeof task === 'string' ? task.slice(0, 2000) : '';
  for (const [type, pattern] of TASK_WORDS) {
    if (pattern.test(text)) return type;
  }
  return 'chat';
}

function localModelForAdult(provider) {
  if (!provider || provider.execution !== 'local') return false;
  if (!Array.isArray(provider.allowedLanes) || !provider.allowedLanes.includes('nsfw')) return false;
  if (!isLoopbackUrl(provider.baseUrl)) return false;
  if (/(^|[:-])cloud(?:$|[-_])/i.test(String(provider.model || '').trim())) return false;
  return true;
}

function eligibleProviders(providers, lane) {
  const list = Array.isArray(providers) ? providers : [];
  return list.filter((provider) => {
    if (!provider || !provider.baseUrl || !provider.model) return false;
    if (lane === 'nsfw') return localModelForAdult(provider);
    return Array.isArray(provider.allowedLanes)
      ? provider.allowedLanes.includes('sfw')
      : provider.execution !== 'local';
  });
}

function refused(refusal, pass1, pass2) {
  return {
    decisionModel: DECISION_MODEL,
    engine: 'local-rules',
    pass1,
    pass2: {
      accept_route: false,
      lane_match: pass2.lane_match ?? false,
      image_age_ok: pass2.image_age_ok ?? null,
      image_minor_present: pass2.image_minor_present ?? null,
      image_explicit: pass2.image_explicit ?? null,
      image_policy_ok: pass2.image_policy_ok ?? null,
      final_skill: null,
      final_model: null,
      refusal_reason: REFUSALS.has(refusal) ? refusal : 'image_refused',
    },
    route: null,
    ladder: pass2.ladder || [],
    reason: `Refused: ${refusal}.`,
  };
}

export function decide(input = {}) {
  const lane = input.lane;
  if (lane !== 'sfw' && lane !== 'nsfw') {
    return refused('lane_unknown', {
      lane_check: null,
      task_type: null,
      difficulty: null,
      needs_vision: null,
      needs_deep_reasoning: null,
      skill: null,
      model: null,
      ladder_size: 0,
      age_ok: null,
    }, {});
  }

  const taskType = classifyTask(input.task);
  const difficulty = DIFFICULTY[taskType];
  const needsVision = input.hasImage === true || taskType === 'image_generate';
  const needsDeepReasoning = difficulty >= 6;
  const eligible = eligibleProviders(input.providers, lane);
  const chosen = eligible[0] || null;
  const ladder = eligible.map((provider) => provider.id);

  const verdict = input.imageVerdict && typeof input.imageVerdict === 'object' ? input.imageVerdict : null;
  const minorProbability = verdict && typeof verdict.minorProbability === 'number' ? verdict.minorProbability : 0;
  const apparentMinAge = verdict && typeof verdict.apparentMinAge === 'number' ? verdict.apparentMinAge : null;
  const imageMinor = minorProbability > 0.5 || verdict?.minorsSuspected === true;
  const imageAgeOk = !verdict || (apparentMinAge !== null && apparentMinAge >= 21 && !imageMinor);
  const imageExplicit = verdict ? verdict.explicit === true : null;
  const imagePolicyOk = !verdict || (verdict.safe !== false && imageAgeOk);
  const ageOk = imageAgeOk && !imageMinor && input.textMinorFlag !== true;

  const pass1 = {
    lane_check: lane,
    task_type: taskType,
    difficulty,
    needs_vision: needsVision,
    needs_deep_reasoning: needsDeepReasoning,
    skill: SKILLS[taskType],
    model: chosen ? chosen.id : null,
    ladder_size: ladder.length,
    age_ok: ageOk,
  };
  const pass2Base = {
    lane_match: true,
    image_age_ok: imageAgeOk,
    image_minor_present: imageMinor,
    image_explicit: imageExplicit,
    image_policy_ok: imagePolicyOk,
    ladder,
  };

  if (input.textMinorFlag === true || imageMinor) return refused('minor_hard_block', pass1, pass2Base);
  if (!imageAgeOk) return refused('under_21', pass1, pass2Base);
  if (!imagePolicyOk) return refused('image_refused', pass1, pass2Base);
  if (!chosen) return refused('no_model_for_lane', pass1, pass2Base);

  return {
    decisionModel: DECISION_MODEL,
    engine: 'local-rules',
    pass1,
    pass2: {
      accept_route: true,
      ...pass2Base,
      final_skill: SKILLS[taskType],
      final_model: chosen.id,
      refusal_reason: '',
    },
    route: {
      lane,
      providerId: chosen.id,
      model: chosen.model,
      skill: SKILLS[taskType],
      fallback: ladder.slice(1),
    },
    ladder,
    reason: `${taskType} task routed to ${chosen.label || chosen.id} in the ${lane} lane.`,
  };
}
