import type { RigCommandResult, RigEditResult, RigSource } from './types.ts';
import { inspectRig } from './rigModel.ts';
import {
  addIndividualFingers,
  addTailBones,
  autoBindMeshes,
  createTemplateRig,
} from './rigOperations.ts';

function result(
  _source: RigSource,
  edit: RigEditResult,
  message: string,
  changed: boolean,
  extras: Partial<RigCommandResult> = {},
): RigCommandResult {
  return {
    ...edit,
    message,
    changed,
    audit: inspectRig(edit.root),
    ...extras,
  };
}

function unchanged(source: RigSource, message: string, extras: Partial<RigCommandResult> = {}) {
  return result(source, {
    root: source.root,
    addedBones: 0,
    createdMeshes: 0,
    reboundVertices: 0,
    warnings: [],
  }, message, false, extras);
}

export function executeRigCommand(
  source: RigSource,
  prompt: string,
  showSkeleton: boolean,
): RigCommandResult {
  const command = prompt.trim().toLowerCase().replace(/[.!]+$/g, '');
  if (!command) return unchanged(source, 'Enter a supported rig command.');

  const tail = command.match(/^(?:add|create)(?:\s+a)?\s+(?:(\d+(?:\.\d+)?)\s+)?tail(?:\s+bones?)?(?:\s+with\s+(\d+(?:\.\d+)?)\s+bones?)?$/);
  if (tail) {
    const count = Number(tail[1] ?? tail[2] ?? 4);
    if (!Number.isInteger(count) || count < 1 || count > 12) {
      return unchanged(source, 'Tail bone count must be an integer from 1 to 12; the rig was not changed.');
    }
    const edit = addTailBones(source.root, count);
    return result(source, edit, `Added ${edit.addedBones} tail bones. ${edit.warnings.join(' ')}`, true);
  }

  if (/^(?:add|create)(?: individual| articulated)? fingers$/.test(command)) {
    const edit = addIndividualFingers(source.root);
    const changed = edit.addedBones > 0;
    return result(
      source,
      edit,
      changed
        ? `Added ${edit.addedBones} finger joints. ${edit.warnings.join(' ')}`
        : `No compatible hands were found. ${edit.warnings.join(' ')}`,
      changed,
    );
  }

  if (/^(?:auto[- ]?bind|bind meshes|skin meshes)(?: meshes)?$/.test(command)) {
    const edit = autoBindMeshes(source.root);
    const changed = edit.createdMeshes > 0;
    const message = changed
      ? `Bound ${edit.createdMeshes} meshes with initial weights. ${edit.warnings.join(' ')}`
      : edit.warnings.join(' ') || 'No unskinned meshes were available; the rig was not changed.';
    return changed ? result(source, edit, message, true) : unchanged(source, message);
  }

  const template = command.match(/^(?:create|new|use)(?: a)? (human|quadruped|fantasy)(?: rig| template)?$/);
  if (template) {
    const root = createTemplateRig(template[1] as 'human' | 'quadruped' | 'fantasy');
    const edit: RigEditResult = {
      root,
      addedBones: inspectRig(root).bones,
      createdMeshes: 0,
      reboundVertices: 0,
      warnings: ['Template armature created; import or add a mesh, then auto-bind and refine weights.'],
    };
    return result(source, edit, `Created a ${template[1]} armature.`, true);
  }

  if (/^(?:show|hide) skeleton$/.test(command) || command === 'toggle skeleton') {
    const visible = command === 'toggle skeleton' ? !showSkeleton : command.startsWith('show');
    return unchanged(source, `${visible ? 'Showing' : 'Hiding'} skeleton.`, { showSkeleton: visible });
  }

  const motion = command.match(/^(?:play|animate|motion) ([a-z0-9][a-z0-9 _-]*)$/);
  if (motion) {
    return unchanged(source, `Motion requested: ${motion[1]}.`, { motionRequest: motion[1] });
  }

  return unchanged(
    source,
    'That command is not supported. Try “Add tail bones.”, “Add individual fingers”, “Auto-bind meshes”, a rig template, skeleton visibility, or “Play walk”.',
  );
}
