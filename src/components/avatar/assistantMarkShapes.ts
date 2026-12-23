


/** assistant-mark-18.svg: the 18 box, drawn under 23 points. */
const MARK_18 = [
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 18 18" width="18" height="18">',
  '<title>Assistant</title>',
  '<defs><linearGradient id="assistant6b18" gradientUnits="userSpaceOnUse" x1="0" y1="1" x2="0" y2="17"><stop offset="0" stop-color="#FF8F4A"/><stop offset="0.55" stop-color="#FF5A55"/><stop offset="0.78" stop-color="#FF4B79"/><stop offset="1" stop-color="#FF3A9F"/></linearGradient></defs>',
  '<circle cx="9" cy="9" r="8" fill="url(#assistant6b18)"/>',
  '<path d="M8.5 3.5L9.5 3.5C9.5 6.85 10.98 8.5 14 8.5L14 9.5C10.98 9.5 9.5 11.15 9.5 14.5L8.5 14.5C8.5 11.15 7.02 9.5 4 9.5L4 8.5C7.02 8.5 8.5 6.85 8.5 3.5Z" fill="#FFFFFF"/>',
  '</svg>',
].join('');

/** assistant-mark.svg: the 28 box, drawn from 23 points to under 34. */
const MARK_28 = [
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 28 28" width="28" height="28">',
  '<title>Assistant</title>',
  '<defs><linearGradient id="assistant6b28" gradientUnits="userSpaceOnUse" x1="0" y1="1" x2="0" y2="27"><stop offset="0" stop-color="#FF8F4A"/><stop offset="0.55" stop-color="#FF5A55"/><stop offset="0.78" stop-color="#FF4B79"/><stop offset="1" stop-color="#FF3A9F"/></linearGradient></defs>',
  '<circle cx="14" cy="14" r="13" fill="url(#assistant6b28)"/>',
  '<path d="M13.5 5L14.5 5C14.5 10.7 16.98 13.5 22 13.5L22 14.5C16.98 14.5 14.5 17.3 14.5 23L13.5 23C13.5 17.3 11.03 14.5 6 14.5L6 13.5C11.03 13.5 13.5 10.7 13.5 5Z" fill="#FFFFFF"/>',
  '</svg>',
].join('');

/** assistant-mark-40.svg: the 40 box, drawn from 34 points up. */
const MARK_40 = [
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40" width="40" height="40">',
  '<title>Assistant</title>',
  '<defs><linearGradient id="assistant6b40" gradientUnits="userSpaceOnUse" x1="0" y1="2" x2="0" y2="38"><stop offset="0" stop-color="#FF8F4A"/><stop offset="0.55" stop-color="#FF5A55"/><stop offset="0.78" stop-color="#FF4B79"/><stop offset="1" stop-color="#FF3A9F"/></linearGradient></defs>',
  '<circle cx="20" cy="20" r="18" fill="url(#assistant6b40)"/>',
  '<path d="M19.33 7L20.67 7C20.67 15.26 24.3 19.33 31.67 19.33L31.67 20.67C24.3 20.67 20.67 24.74 20.67 33L19.33 33C19.33 24.74 15.7 20.67 8.33 20.67L8.33 19.33C15.7 19.33 19.33 15.26 19.33 7Z" fill="#FFFFFF"/>',
  '</svg>',
].join('');

/** Her small mark's three drawings, each a whole file's text, named by the box it is drawn in. */
export interface AssistantMarkShapes {
  box18: string;
  box28: string;
  box40: string;
}

/** Her small mark as delivered. */
export const ASSISTANT_MARK_SHAPES: Readonly<AssistantMarkShapes> = { box18: MARK_18, box28: MARK_28, box40: MARK_40 };
