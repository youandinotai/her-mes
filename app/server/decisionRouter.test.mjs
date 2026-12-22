import assert from 'node:assert/strict';
import { test } from 'node:test';

import { classifyTask, decide, DECISION_MODEL } from './decisionRouter.mjs';

const cloudSfw = {
  id: 'cloud-sfw',
  label: 'Cloud SFW',
  baseUrl: 'https://api.example/v1',
  model: 'sfw-model',
  execution: 'hosted',
  allowedLanes: ['sfw'],
};
const cloudTagged = {
  id: 'ollama-cloud',
  label: 'Ollama cloud',
  baseUrl: 'http://127.0.0.1:11434/v1',
  model: 'minimax-m3:cloud',
  execution: 'local',
  allowedLanes: ['sfw', 'nsfw'],
};
const localAdult = {
  id: 'local-adult',
  label: 'Local adult model',
  baseUrl: 'http://127.0.0.1:11434/v1',
  model: 'robit/ornith-1.5-obliterated:9b',
  execution: 'local',
  allowedLanes: ['sfw', 'nsfw'],
};

test('decide classifies task types into the fixed option list', () => {
  assert.equal(classifyTask('Make a turntable GLB of the avatar'), 'model3d');
  assert.equal(classifyTask('Render a full-body outfit portrait'), 'image_generate');
  assert.equal(classifyTask('Write lore for a harbor city and a quest line'), 'world');
  assert.equal(classifyTask('Hello there'), 'chat');
});

test('decide routes an SFW world task to the first SFW provider with a fallback ladder', () => {
  const result = decide({
    lane: 'sfw',
    task: 'Write lore for a harbor city',
    providers: [cloudSfw, localAdult],
  });
  assert.equal(result.decisionModel, DECISION_MODEL);
  assert.equal(result.pass1.task_type, 'world');
  assert.equal(result.pass1.needs_deep_reasoning, true);
  assert.equal(result.pass1.age_ok, true);
  assert.equal(result.pass2.accept_route, true);
  assert.equal(result.route.lane, 'sfw');
  assert.equal(result.route.providerId, 'cloud-sfw');
  assert.equal(result.route.skill, 'studio-world');
  assert.deepEqual(result.route.fallback, ['local-adult']);
  assert.equal(result.pass1.ladder_size, 2);
});

test('decide never routes the adult lane to a hosted or cloud-tagged model', () => {
  const blocked = decide({
    lane: 'nsfw',
    task: 'Render a portrait',
    providers: [cloudSfw, cloudTagged],
  });
  assert.equal(blocked.route, null);
  assert.equal(blocked.pass2.accept_route, false);
  assert.equal(blocked.pass2.refusal_reason, 'no_model_for_lane');

  const allowed = decide({
    lane: 'nsfw',
    task: 'Render a portrait',
    providers: [cloudSfw, cloudTagged, localAdult],
  });
  assert.equal(allowed.route.providerId, 'local-adult');
  assert.equal(allowed.route.skill, 'studio-image');
  assert.equal(allowed.pass1.needs_vision, true);
  assert.deepEqual(allowed.ladder, ['local-adult']);
});

test('decide refuses a minor signal as a hard block and an under-21 age as under_21', () => {
  const minor = decide({
    lane: 'nsfw',
    task: 'A world brief',
    providers: [localAdult],
    imageVerdict: { minorProbability: 0.6, apparentMinAge: 25, safe: true },
  });
  assert.equal(minor.route, null);
  assert.equal(minor.pass2.refusal_reason, 'minor_hard_block');
  assert.equal(minor.pass1.age_ok, false);

  const young = decide({
    lane: 'nsfw',
    task: 'A portrait brief',
    providers: [localAdult],
    imageVerdict: { minorProbability: 0.01, apparentMinAge: 19, safe: true },
  });
  assert.equal(young.route, null);
  assert.equal(young.pass2.refusal_reason, 'under_21');
  assert.equal(young.pass2.image_age_ok, false);

  const textFlag = decide({ lane: 'sfw', task: 'a brief', providers: [cloudSfw], textMinorFlag: true });
  assert.equal(textFlag.pass2.refusal_reason, 'minor_hard_block');

  const safeImage = decide({
    lane: 'nsfw',
    task: 'A portrait brief',
    providers: [localAdult],
    imageVerdict: { minorProbability: 0.01, apparentMinAge: 30, safe: true, explicit: true },
  });
  assert.equal(safeImage.pass2.accept_route, true);
  assert.equal(safeImage.pass2.image_explicit, true);
});

test('decide refuses an unknown lane and never echoes the task text', () => {
  const unknown = decide({ lane: 'bogus', task: 'hello', providers: [cloudSfw] });
  assert.equal(unknown.route, null);
  assert.equal(unknown.pass2.refusal_reason, 'lane_unknown');

  const sentinel = 'PRIVATE_SENTINEL_TEXT_9f2c';
  const result = decide({ lane: 'sfw', task: `${sentinel} world lore`, providers: [cloudSfw] });
  assert.equal(JSON.stringify(result).includes(sentinel), false);
});
