import {physicalDeviceId, projectComputers} from '../lib/shared/project-computers.mjs';
import {uuid} from './chat.mjs';

export const projectAccessHelp = `omni projects members <project-id>
omni projects devices <project-id>
omni projects device-access <project-id> <member-id> [none | all | selected <computer-id> ...]
Omit the mode to read the current grant. Use a project computer ID from devices to select an original or a copy separately.
All includes future computers in this project. The creator and project admins can manage grants.`;

export async function projectAccess(request, [action, projectId, ...args]) {
  const base = '/api/projects/' + uuid(projectId, 'Project ID');
  if (action === 'members' || action === 'devices') {
    if (args.length) throw Error(projectAccessHelp);
    const snapshot = await request(base + '/snapshot?view=omni-' + action);
    if (action === 'members') {
      return snapshot.members.map(({id, displayName}) => ({
        id, displayName, role: id === snapshot.project.ownerId ? 'owner' :
          snapshot.project.adminIds?.includes(id) ? 'admin' : 'member'
      }));
    }
    return projectComputers(snapshot).map(desk => ({
      id: desk.id, name: desk.name, physicalDeviceId: physicalDeviceId(desk),
      deviceDenied: desk.deviceDenied ?? null, accessLocked: desk.accessLocked ?? null
    }));
  }

  const [memberId, mode, ...ids] = args;
  if (action !== 'device-access' || !memberId) throw Error(projectAccessHelp);
  const route = base + '/members/' + uuid(memberId, 'Member ID') + '/device-access';
  if (mode === undefined) return request(route);
  if (!['all', 'none', 'selected'].includes(mode) || (mode === 'selected') !== (ids.length > 0)) {
    throw Error(projectAccessHelp);
  }
  const computerIds = [...new Set(ids.map(id => uuid(id, 'Computer ID')))];
  const {revision} = await request(route);
  return request(route, 'PUT', {mode, computerIds, revision});
}
