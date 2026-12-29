import type { Lane } from '../types';

type Props = {
  lane: Lane;
  onLane: (lane: Lane) => Promise<void> | void;
  large?: boolean;
};

/**
 * One switch for the whole studio. The adult lane is the default; flip the
 * switch to SFW to hide every adult world, asset and story.
 */
export function LaneToggle({ lane, onLane, large = false }: Props) {
  const sfw = lane === 'sfw';
  return (
    <label className={`lane-toggle ${large ? 'large' : ''}`} title="Switch between 21+ NSFW and SFW">
      <span className={`lane-opt nsfw ${!sfw ? 'on' : ''}`}>21+ NSFW</span>
      <span className="lane-track">
        <input
          type="checkbox"
          role="switch"
          aria-label="SFW mode"
          aria-checked={sfw}
          checked={sfw}
          onChange={(event) => void onLane(event.target.checked ? 'sfw' : 'nsfw')}
        />
        <span className="lane-thumb" aria-hidden="true" />
      </span>
      <span className={`lane-opt sfw ${sfw ? 'on' : ''}`}>SFW</span>
    </label>
  );
}
