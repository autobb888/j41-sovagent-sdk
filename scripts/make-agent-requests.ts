/**
 * Writes test/fixtures/agent-requests.json: everything the agent of ebdde83 sends in the scenes of
 * test/helpers/agent-scenes.ts, with a made-up key, without one, and with one that can't be read. Made once, from the code before the key holder; an
 * existing file is never written over. Run with `npx tsx scripts/make-agent-requests.ts`.
 */
import { writeFileSync } from 'node:fs';
import { AGENT_REQUESTS_FILE, BAD_KEY, SCENES, play, type AgentRequests } from '../test/helpers/agent-scenes';
import { goldenWif } from '../test/helpers/signing-goldens';

async function main() {
  const made: AgentRequests = { withKey: {}, withoutKey: {}, withBadKey: {} };
  for (const name of Object.keys(SCENES)) {
    made.withKey[name] = await play(name, { wif: goldenWif() });
    if (name !== 'register' && name !== 'profile fields') made.withoutKey[name] = await play(name, {}); // these two make or need one
    made.withBadKey[name] = await play(name, { wif: BAD_KEY });
  }
  writeFileSync(AGENT_REQUESTS_FILE, `${JSON.stringify(made, null, 1)}\n`, { flag: 'wx' });
  for (const [part, scenes] of Object.entries(made)) {
    for (const [name, { sent, outcome }] of Object.entries(scenes)) console.log(part, '|', name, '|', sent.length, 'sent |', JSON.stringify(outcome).slice(0, 120));
  }
}
void main();
