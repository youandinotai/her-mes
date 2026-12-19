import * as THREE from 'three';

export type SceneAnimationController = {
  select: (name: string) => void;
  setPlaying: (playing: boolean) => void;
  update: (delta: number) => void;
  dispose: () => void;
};

export function createAnimationController(
  root: THREE.Object3D,
  clips: THREE.AnimationClip[],
  reducedMotion: boolean,
): SceneAnimationController {
  const mixer = new THREE.AnimationMixer(root);
  let action: THREE.AnimationAction | null = null;
  let playing = true;
  let disposed = false;

  const applyPlaybackState = () => {
    if (action) action.paused = !playing || reducedMotion;
  };

  return {
    select(name) {
      if (disposed) return;
      const clip = clips.find((candidate) => candidate.name === name);
      if (!clip) {
        mixer.stopAllAction();
        action = null;
        return;
      }
      if (action?.getClip() === clip) return;
      mixer.stopAllAction();
      action = mixer.clipAction(clip);
      action.reset().play();
      applyPlaybackState();
    },
    setPlaying(value) {
      playing = value;
      applyPlaybackState();
    },
    update(delta) {
      if (!disposed && playing && !reducedMotion) mixer.update(delta);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      mixer.stopAllAction();
      mixer.uncacheRoot(root);
      action = null;
    },
  };
}
