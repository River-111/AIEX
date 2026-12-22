import { create } from 'zustand';

type DepthAlert = {
  time:number; side:'buy'|'sell'; price:number; before:number; after:number;
  matched:number; kind:string;
};

// Only the latest change per active sampler crosses the chart/assistant boundary.
export const useDepthAlerts = create<Record<string,DepthAlert | undefined>>(()=>({}));
