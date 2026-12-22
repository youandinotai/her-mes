import * as THREE from 'three';

export type SceneAnimationState = {
  name: string | null;
  playing: boolean;
  time: number;
  duration: number;
  speed: number;
  loop: boolean;
};

export function watchReducedMotion(
  query: MediaQueryList,
  onChange: (reduced: boolean) => void,
): () => void {
  const listener = (event: MediaQueryListEvent) => onChange(event.matches);
  onChange(query.matches);
  query.addEventListener('change', listener);
  return () => query.removeEventListener('change', listener);
}

export type SceneAnimationController = {
  select: (name: string) => void;
  setPlaying: (playing: boolean) => void;
  setSpeed: (speed: number) => void;
  setLoop: (loop: boolean) => void;
  seek: (time: number) => void;
  setReducedMotion: (reduced: boolean) => void;
  getState: () => SceneAnimationState;
  update: (delta: number) => void;
  dispose: () => void;
};

export function createAnimationController(
  root: THREE.Object3D,
  clips: THREE.AnimationClip[],
  reducedMotion: boolean,
  onFinished?: () => void,
): SceneAnimationController {
  const mixer = new THREE.AnimationMixer(root);
  let action: THREE.AnimationAction | null = null;
  let playing = !reducedMotion;
  let speed = 1;
  let loop = true;
  let disposed = false;

  mixer.addEventListener('finished', (event) => {
    if (disposed || event.action !== action || loop) return;
    playing = false;
    action.paused = true;
    action.time = action.getClip().duration;
    onFinished?.();
  });

  const applyPlaybackState = () => {
    if (!action) return;
    action.paused = !playing;
    action.timeScale = speed;
    action.setLoop(loop ? THREE.LoopRepeat : THREE.LoopOnce, Infinity);
    action.clampWhenFinished = !loop;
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
      if (value && action && !loop && action.time >= action.getClip().duration) {
        action.reset();
        action.time = 0;
        action.play();
        mixer.update(0);
      }
      playing = value;
      applyPlaybackState();
    },
    setSpeed(value) {
      speed = Number.isFinite(value) ? Math.max(0.1, Math.min(4, value)) : 1;
      applyPlaybackState();
    },
    setLoop(value) {
      loop = value;
      applyPlaybackState();
    },
    seek(time) {
      if (disposed || !action) return;
      const duration = action.getClip().duration;
      action.reset();
      action.time = Math.max(0, Math.min(duration, Number.isFinite(time) ? time : 0));
      action.play();
      mixer.update(0);
      applyPlaybackState();
    },
    setReducedMotion(reduced) {
      if (!reduced) return;
      playing = false;
      applyPlaybackState();
    },
    getState() {
      return {
        name: action?.getClip().name ?? null,
        playing,
        time: action?.time ?? 0,
        duration: action?.getClip().duration ?? 0,
        speed,
        loop,
      };
    },
    update(delta) {
      if (!disposed && playing) mixer.update(delta);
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
