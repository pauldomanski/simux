/* The machines screens of setup (DESIGN.md S0 to S9). Owned by onboarding
 * Track 1.
 *
 * Each screen is exported in `steps` under its StepId, and the setup sheet
 * draws it through the step registry (../steps.ts). */

import type { StepModule } from '../steps';
import CheckMac from './CheckMac';
import CheckServer from './CheckServer';
import InstallPlan from './InstallPlan';
import MachineChoice from './MachineChoice';
import MachineReady from './MachineReady';
import MoveToApplications from './MoveToApplications';
import ServerAddress from './ServerAddress';
import ServerKey from './ServerKey';
import TrustServer from './TrustServer';
import Welcome from './Welcome';

export const steps: StepModule = {
  'mac-check': CheckMac,
  'mac-install': InstallPlan,
  'machine-choice': MachineChoice,
  'machine-ready': MachineReady,
  'move-to-applications': MoveToApplications,
  'server-address': ServerAddress,
  'server-check': CheckServer,
  'server-key': ServerKey,
  'server-trust': TrustServer,
  welcome: Welcome,
};
