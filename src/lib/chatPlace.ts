


export interface ChatPlace {
  /** How far down the chat's scroll he stood, in points. */
  scrollTop: number;
  /** The replies he had seen when he scrolled away from the newest, for the new messages pill. */
  seen: ReadonlySet<string>;
}

const places = new Map<string, ChatPlace>();

/** The key a lane's place is held by: its box and its lane. */
export function chatPlaceKey(host: string, lane: string): string {
  return `${host}\u0000${lane}`;
}

/** Hold where he stands in this lane's chat; null says he is at its newest, and forgets any place held. */
export function keepChatPlace(key: string, place: ChatPlace | null): void {
  if (place === null) places.delete(key);
  else places.set(key, place);
}

/** Where he left this lane's chat, or null when he left it at its newest (or never scrolled it). */
export function chatPlaceOf(key: string): ChatPlace | null {
  return places.get(key) ?? null;
}

/** Forget every place, for a test. */
export function forgetChatPlacesForTest(): void {
  places.clear();
}
