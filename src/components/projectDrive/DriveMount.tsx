/* THE PROJECT FOLDER'S PLACE IN THE APP (components/projectDrive): nothing at all until a folder is open, then the folder,
 * full screen under the top bar, from its own chunk (components/LazyView), so the app paints exactly as before and an
 * estate with no project folder never loads it. App mounts this once, beside the usage board. */
import { useDriveView } from '../../lib/projectDrive';
import { lazyView } from '../LazyView';

const ProjectDriveSheet = lazyView(() => import('./ProjectDrive').then((m) => m.default));

const NO_PROPS = {};

export default function DriveMount(): JSX.Element | null {
  const open = useDriveView() !== null;
  return open ? <ProjectDriveSheet {...NO_PROPS} /> : null;
}
