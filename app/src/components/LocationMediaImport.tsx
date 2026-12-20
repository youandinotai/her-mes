import { useState } from 'react';
import type { FormEvent } from 'react';
import { api, ApiError } from '../api';
import type {
  Bundle,
  LocationMediaMime,
  LocationMediaUploadItem,
  LoreEntry,
} from '../types';

type Props = {
  location: LoreEntry;
  onBundle: (bundle: Bundle) => void;
  notify: (message: string) => void;
};

type StillFiles = [File | null, File | null, File | null];
type StillAlts = [string, string, string];

const STILL_LABELS = ['Still image 1', 'Still image 2', 'Still image 3'] as const;

function readFile(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error(`Could not read ${file.name}.`));
    reader.onload = () => {
      if (typeof reader.result !== 'string' || !reader.result.includes(';base64,')) {
        reject(new Error(`Could not read ${file.name} as local media.`));
        return;
      }
      resolve(reader.result.slice(reader.result.indexOf(';base64,') + 8));
    };
    reader.readAsDataURL(file);
  });
}

async function uploadItem<T extends LocationMediaMime>(file: File, alt: string): Promise<LocationMediaUploadItem & { mime: T }> {
  return {
    name: file.name,
    mime: file.type as T,
    dataBase64: await readFile(file),
    alt: alt.trim(),
  };
}

export function LocationMediaImport({ location, onBundle, notify }: Props) {
  const [motion, setMotion] = useState<File | null>(null);
  const [stills, setStills] = useState<StillFiles>([null, null, null]);
  const [motionAlt, setMotionAlt] = useState('');
  const [stillAlts, setStillAlts] = useState<StillAlts>(['', '', '']);
  const [sourceNote, setSourceNote] = useState('');
  const [pending, setPending] = useState(false);

  const setStill = (index: number, file: File | null) => {
    setStills((current) => current.map((item, itemIndex) => itemIndex === index ? file : item) as StillFiles);
  };

  const setStillAlt = (index: number, alt: string) => {
    setStillAlts((current) => current.map((item, itemIndex) => itemIndex === index ? alt : item) as StillAlts);
  };

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (pending || !motion || stills.some((file) => !file)) return;
    const form = event.currentTarget;
    const selectedMotion = motion;
    const selectedStills = stills as [File, File, File];
    setPending(true);
    try {
      const result = await api.replaceLocationMedia(location.id, {
        sourceNote: sourceNote.trim(),
        motion: await uploadItem<'image/gif' | 'video/mp4'>(selectedMotion, motionAlt),
        stills: [
          await uploadItem(selectedStills[0], stillAlts[0]),
          await uploadItem(selectedStills[1], stillAlts[1]),
          await uploadItem(selectedStills[2], stillAlts[2]),
        ],
      });
      onBundle(result.bundle);
      notify('Private location media replaced.');
      form.reset();
      setMotion(null);
      setStills([null, null, null]);
      setMotionAlt('');
      setStillAlts(['', '', '']);
      setSourceNote('');
    } catch (error) {
      notify(error instanceof ApiError ? error.message : error instanceof Error ? error.message : 'Location media did not save.');
    } finally {
      setPending(false);
    }
  };

  return (
    <details className="location-media-import">
      <summary>Replace private media</summary>
      <form onSubmit={submit}>
        <p className="studio-fine">Select exactly one motion file and three matching stills. Files stay on this private server.</p>
        <div className="location-media-fields">
          <label className="field">
            <span>Motion GIF or MP4</span>
            <input
              type="file"
              accept="image/gif,video/mp4"
              onChange={(event) => setMotion(event.target.files?.[0] ?? null)}
              required
            />
          </label>
          <label className="field">
            <span>Motion description</span>
            <input
              value={motionAlt}
              onChange={(event) => setMotionAlt(event.target.value)}
              minLength={8}
              maxLength={240}
              required
            />
          </label>
          {[0, 1, 2].map((index) => (
            <div className="location-media-still-fields" key={index}>
              <label className="field">
                <span>{STILL_LABELS[index]}</span>
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  onChange={(event) => setStill(index, event.target.files?.[0] ?? null)}
                  required
                />
              </label>
              <label className="field">
                <span>Still {index + 1} description</span>
                <input
                  value={stillAlts[index]}
                  onChange={(event) => setStillAlt(index, event.target.value)}
                  minLength={8}
                  maxLength={240}
                  required
                />
              </label>
            </div>
          ))}
        </div>
        <label className="field">
          <span>Source note</span>
          <textarea
            rows={2}
            value={sourceNote}
            onChange={(event) => setSourceNote(event.target.value)}
            minLength={8}
            maxLength={500}
            required
          />
        </label>
        <button className="btn primary" type="submit" disabled={pending || !motion || stills.some((file) => !file)}>
          {pending ? 'Saving private media…' : 'Save media set'}
        </button>
      </form>
    </details>
  );
}
