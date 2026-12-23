

import { createContext, useContext } from 'react';

export const SheetBeside = createContext(false);

/** Does the sheet this body is in stand beside the lane's chat? */
export function useSheetBeside(): boolean {
  return useContext(SheetBeside);
}
