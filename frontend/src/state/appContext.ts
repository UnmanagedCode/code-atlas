import { createContext, useContext } from 'react';
import type { Nav } from '@/lib/activate';
import type { Route } from '@/lib/route';
import type { Target } from '@/lib/types';
import type { AtlasStore, StoreState } from './atlasStore';

export interface AppCtx {
  route: Route;
  target: Target | null;
  nav: Nav;
  state: StoreState;
  store: AtlasStore;
}

export const AppContext = createContext<AppCtx | null>(null);

export function useApp(): AppCtx {
  const v = useContext(AppContext);
  if (!v) throw new Error('useApp outside AppContext');
  return v;
}
