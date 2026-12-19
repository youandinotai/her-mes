import { SCENERY_PRESETS, type SceneryPresetId, type ScenerySettings } from '../scenery';

type Props = {
  settings: ScenerySettings;
  reducedMotion: boolean;
  onChange: (settings: ScenerySettings) => void;
};

export function SceneryPanel({ settings, reducedMotion, onChange }: Props) {
  return (
    <div className="scenery-panel" aria-label="Scenery controls">
      <label className="scenery-preset">
        <span>Scenery</span>
        <select
          aria-label="Scenery preset"
          value={settings.preset}
          onChange={(event) => onChange({ ...settings, preset: event.target.value as SceneryPresetId })}
        >
          {SCENERY_PRESETS.map((preset) => (
            <option key={preset.id} value={preset.id} title={preset.description}>{preset.label}</option>
          ))}
        </select>
      </label>
      <label className="scenery-toggle">
        <input
          type="checkbox"
          checked={settings.grid}
          onChange={(event) => onChange({ ...settings, grid: event.target.checked })}
        />
        <span>Grid</span>
      </label>
      <label className={`scenery-toggle ${reducedMotion ? 'disabled' : ''}`}>
        <input
          type="checkbox"
          checked={settings.autoOrbit && !reducedMotion}
          disabled={reducedMotion}
          onChange={(event) => onChange({ ...settings, autoOrbit: event.target.checked })}
        />
        <span>{reducedMotion ? 'Orbit off · reduced motion' : 'Auto-orbit'}</span>
      </label>
    </div>
  );
}
