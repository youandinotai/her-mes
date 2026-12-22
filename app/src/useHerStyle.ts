import { useEffect, useState } from 'react';
import { getHerStyle, subscribeHerStyle } from './herStyle';
import type { HerStyle } from './herStyle';

/** Her saved look and worn outfit, kept in sync between the Her tab and the chat. */
export function useHerStyle(): HerStyle {
  const [style, setStyle] = useState<HerStyle>(getHerStyle);
  useEffect(() => subscribeHerStyle(() => setStyle(getHerStyle())), []);
  return style;
}
