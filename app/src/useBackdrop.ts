import { useCallback, useState } from 'react';
import {
  clearBackdropImage,
  loadBackdropImage,
  loadBackdropSettings,
  resolveBackdropSettings,
  saveBackdropImage,
  saveBackdropSettings,
  type BackdropSettings,
} from './backdrop';

// Owns the applied backdrop. The picker holds a draft and commits everything
// here in one step, so Cancel never changes what is stored.
export function useBackdrop() {
  const [settings, setSettings] = useState<BackdropSettings>(() => loadBackdropSettings());
  const [image, setImage] = useState<string | null>(() => loadBackdropImage());

  const apply = useCallback((next: BackdropSettings, nextImage: string | null): string | null => {
    const safe = resolveBackdropSettings(next, nextImage);
    if (nextImage) {
      if (!saveBackdropImage(nextImage)) return 'Browser storage is full. Remove the custom image, then try again.';
    } else {
      clearBackdropImage();
    }
    saveBackdropSettings(safe);
    setImage(nextImage);
    setSettings(safe);
    return null;
  }, []);

  return { settings, image, apply };
}
