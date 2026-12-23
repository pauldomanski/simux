/* The seats screens of setup (DESIGN.md S10 to S12). Owned by onboarding Track 2.
 *
 * The step registry (../steps.ts) lazy loads this folder and draws each screen
 * from `steps` under its StepId, in setup and in the Add seat dialog alike. */

import type { StepModule } from '../steps';
import AddSeat from './AddSeat';
import SeatReady from './SeatReady';
import SignInMac from './SignInMac';
import SignInServer from './SignInServer';

export const steps: StepModule = {
  'seat-add': AddSeat,
  'seat-signin-mac': SignInMac,
  'seat-signin-server': SignInServer,
  'seat-ready': SeatReady,
};
