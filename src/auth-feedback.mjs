import {englishDiagnostic,projectDeviceDenied} from './diagnostics.mjs';
export function formatCliError(error) {
  if(error.signInRejected||['AUTH_BLOCKED','AUTH_INVALID_CREDENTIALS','AUTH_RATE_LIMITED'].includes(error.code)){
    return 'Sign-in failed. Please try again later.';
  }
  if(error.code==='PROJECT_DEVICE_FORBIDDEN')return 'Error: '+projectDeviceDenied;
  return 'Error: '+englishDiagnostic(error.message);
}
