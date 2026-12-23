

import { showAgent, useStore } from '../store/useStore';
import { useSurfaceStore } from '../store/useSurfaceStore';
import { chatPlaceKey, keepChatPlace } from './chatPlace';
import { seatForAddress } from './laneMap';
import { laneNamer } from './laneNames';
import type { NoticeDoor } from './notices';

export function chatDoorFor(host: string, lane: string): NoticeDoor | undefined {
  const seat = seatForAddress(useStore.getState().projects, { host, lane });
  if (!seat) return undefined;
  const surface = useSurfaceStore.getState().surface;
  const shown = useStore.getState().agent === seat.id && surface.kind === 'agent';
  if (shown) return undefined;
  const id = seat.id;
  const place = chatPlaceKey(host, lane);
  return {
    words: `Open ${laneNamer().words(lane, lane, host)}'s chat`,
    run: () => { keepChatPlace(place, null); showAgent(id); },
  };
}
