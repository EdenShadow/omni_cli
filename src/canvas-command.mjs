import {accountRequest} from './account-request.mjs';
import {uuid} from './chat.mjs';

const help = `omni canvas lock <project-id> <canvas-id>
omni canvas unlock <project-id> <canvas-id>
omni canvas lock-status <project-id> <canvas-id>

The canvas creator and project owner can manage automatic personal sessions for new visitors.
Locking keeps existing conversations available. Unlocking restores automatic creation.`;

export async function canvasCommand(state, args) {
  if (!args.length || args.includes('--help') || args.includes('-h')) {
    console.log(help);
    return;
  }
  const [action, project, canvas] = args;
  if (args.length !== 3 || !['lock', 'unlock', 'lock-status'].includes(action)) throw Error(help);
  const path = `/api/projects/${uuid(project, 'Project ID')}/canvases/${uuid(canvas, 'Canvas ID')}`;
  const request = accountRequest(state);
  const {personalSessionLock: policy} = await request(path);
  if (!policy || typeof policy.locked !== 'boolean' || !Number.isSafeInteger(policy.revision)) {
    throw Error('This server did not return a canvas session lock policy.');
  }
  if (policy.canManage !== true) throw Error('Only the canvas creator and project owner can manage this lock.');
  const result = action === 'lock-status' ? policy : await request(path + '/personal-session-lock', 'PUT', {
    locked: action === 'lock',
    revision: policy.revision,
  });
  console.log(JSON.stringify({locked: result.locked, revision: result.revision}));
}
