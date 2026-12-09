import { handleTeamRequest } from '../_shared/team-gateway.js';

export function onRequest({ request, env }) {
  return handleTeamRequest(request, env);
}
