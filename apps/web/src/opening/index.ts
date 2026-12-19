import { lazy } from 'react';
export { Cover } from './Cover.tsx';
export const Encounter=lazy(async()=>({default:(await import('./Encounter.tsx')).Encounter}));
export const Creation=lazy(async()=>({default:(await import('./Creation.tsx')).Creation}));
