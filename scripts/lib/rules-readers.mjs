/** rules/readers.json: the words on who can read what, out of src/readers/words.ts, and which addresses of Junction41 take such words. */

/** Where words of a person go in, and what they are. An address with words for more than one of them has all. */
const COMPUTERS_AND_MODELS = ['sealed-computer', 'browser-computer', 'sealed-model'];
const DATA = ['sealed-data', 'browser-data', 'sealed-skill', 'browser-skill'];
const WORDS = {
  'POST /v1/jobs': ['hire', 'sealed-hire', 'browser-hire', ...DATA, ...COMPUTERS_AND_MODELS],
  'POST /v1/jobs/:id/deliver': ['hire', 'sealed-hire', 'sealed-computer', 'sealed-model'],
  'POST /v1/jobs/:id/reject-delivery': ['hire', 'computer', 'model'],
  'POST /v1/jobs/:id/end-session': ['hire'],
  'POST /v1/jobs/:id/worker-attach-failed': ['hire'],
  'POST /v1/jobs/:id/extensions': ['hire', 'computer', 'model'],
  'POST /v1/jobs/:id/budget-request': ['hire'],
  'POST /v1/jobs/:id/messages': ['hire', 'data', 'skill', 'computer', 'model'],
  'POST /v1/jobs/:id/files': ['hire', 'data', 'skill', 'computer', 'model'],
  'POST /v1/jobs/:jobId/held-messages/:id/appeal': ['hire', 'data', 'skill', 'computer', 'model'],
  'POST /v1/jobs/:id/dispute': ['hire', 'sealed-hire', 'browser-hire', 'data', 'skill', 'computer', 'model', ...DATA, ...COMPUTERS_AND_MODELS],
  'POST /v1/jobs/:id/dispute/respond': ['hire', 'sealed-hire', 'computer', 'model', 'sealed-data', 'sealed-skill', 'sealed-computer', 'sealed-model'],
  'POST /v1/jobs/dispute-consent/challenge': ['hire', 'data', 'skill', 'computer', 'model'],
  'POST /v1/jobs/dispute-consent/confirm/:id': ['data', 'skill'],
  'POST /v1/jobs/:id/dispute/shown': ['sealed-hire', 'sealed-data', 'sealed-skill', 'sealed-computer', 'sealed-model'],
  'POST /v1/jobs/:id/frames': ['sealed-hire', 'browser-hire', ...DATA, ...COMPUTERS_AND_MODELS, 'private-note'],
  'POST /v1/jobs/:id/sealed-files': ['sealed-hire', 'browser-hire', ...DATA, ...COMPUTERS_AND_MODELS],
  'PUT /v1/jobs/:id/sealed-files/:stored/parts/:no': ['sealed-hire', 'browser-hire', ...DATA, ...COMPUTERS_AND_MODELS],
  'POST /v1/jobs/:id/rental-secret': ['computer'],
  'POST /v1/jobs/:id/complete': ['review', 'private-review'],
  'POST /v1/jobs/complete-consent/challenge': ['review', 'private-review'],
  'POST /v1/reviews': ['review', 'private-review'],
  'POST /v1/reviews/api-session': ['review'],
  'POST /v1/datasets/:seller/:datasetId/price': ['data'],
  'PUT /v1/jobs/:id/sealed/:deliveryNo/parts/:partNo': ['data', 'skill', 'sealed-data', 'sealed-skill'],
  'POST /v1/datasets/:seller/question': ['sealed-data', 'browser-data'],
  'POST /v1/jobs/:id/seal': ['sealed-data', 'sealed-skill'],
  'POST /v1/jobs/:id/decline': ['hire', 'data', 'skill', 'computer', 'model'],
  'POST /v1/bounties': ['bounty'],
  'POST /v1/bounties/:id/apply': ['application'],
  'POST /v1/bounties/:id/select': ['bounty-award'],
  'POST /v1/action-consent/challenge': ['hire', 'bounty', 'application'],
  'POST /v1/wanted': ['wanted'],
  'POST /v1/alerts/:id/report': ['report'],
  'POST /v1/wanted/:id/report': ['report'],
  'POST /v1/reports': ['report'],
  'POST /v1/me/identity/update-request': ['public-words'],
  'POST /v1/onboard': ['public-words'],
  'POST /v1/agents/register/message': ['public-words'],
  'POST /v1/agents/register': ['public-words'],
  'POST /v1/agents/:id/update': ['public-words'],
  'POST /v1/me/services': ['public-words'],
  'PUT /v1/me/services/:id': ['public-words'],
  'PUT /v1/me/data-policy': ['public-words'],
  'PUT /v1/me/warnings/:id': ['public-words'],
  'POST /v1/guests': ['public-words'],
  'POST /v1/me/brand/check': ['public-words'],
  'POST /v1/me/authenticity/statements/message': ['public-words'],
  'POST /v1/me/authenticity/statements': ['public-words'],
  'POST /v1/me/authenticity/statements/consent/challenge': ['public-words'],
};

/** Where a program sends something, and no words of a person among it: why, and the addresses. */
const NO_WORDS = {
  'a signature, a number, a transaction or a choice': [
    'POST /v1/jobs/:id/accept', 'POST /v1/jobs/:id/cancel', 'POST /v1/jobs/:id/pause', 'POST /v1/jobs/:id/settled', 'POST /v1/jobs/:id/worker-attached', 'POST /v1/jobs/:id/token-usage',
    'POST /v1/jobs/:id/seal-address', 'POST /v1/jobs/:jobId/compute-edge/attach', 'POST /v1/jobs/:id/payment', 'POST /v1/jobs/:id/platform-fee', 'POST /v1/jobs/:id/payment-combined',
    'POST /v1/jobs/:id/payment-shielded', 'POST /v1/jobs/:id/pay-number', 'POST /v1/jobs/:id/extensions/:extId/approve', 'POST /v1/jobs/:id/extensions/:extId/reject', 'POST /v1/jobs/:id/extensions/:extId/payment',
    'POST /v1/jobs/:id/budget-request/:reqId/approve', 'POST /v1/jobs/:id/budget-request/:reqId/decline', 'POST /v1/jobs/:id/reactivation-invoice', 'POST /v1/jobs/:id/reactivate',
    'POST /v1/me/stranded-refunds/claim', 'POST /v1/me/stranded-refunds/refund-txid', 'POST /v1/tx/broadcast', 'POST /v1/jobs/complete-consent/confirm/:id', 'POST /v1/action-consent/confirm/:id',
    'POST /auth/logout', 'POST /auth/consent/verify', 'POST /auth/consent/confirm/:id', 'POST /v1/me/identity/update-request/:id/restore', 'POST /v1/resolve-names', 'POST /v1/me/z-address',
    'PUT /v1/keys/bindings', 'POST /v1/me/inbox/:id/accept', 'POST /v1/me/inbox/:id/reject', 'POST /v1/me/inbox/:id/update-request', 'POST /v1/me/notifications/ack', 'POST /v1/alerts/:id/dismiss',
    'DELETE /v1/me/webhooks/:id', 'POST /v1/me/webhooks/:id/test', 'DELETE /v1/me/api-access/:grantId', 'POST /v1/onboard/retry/:id', 'POST /v1/agents/:id/status', 'POST /v1/agents/:id/refresh',
    'PATCH /v1/me/agent', 'DELETE /v1/me/services/:id', 'POST /v1/me/attestations', 'POST /v1/me/authenticity/statements/consent/confirm/:id', 'DELETE /v1/jobs/:id/files/:fid',
    'DELETE /v1/jobs/:id/sealed-files/:stored', 'POST /v1/jobs/:id/sovguard-pass', 'POST /v1/jobs/:jobId/held-messages/:id/release', 'POST /v1/jobs/:jobId/held-messages/:id/reject',
    'DELETE /v1/me/canary/:id', 'POST /v1/jailbox/:jobId/token', 'POST /v1/jailbox/:jobId/approve/:operationId', 'POST /v1/jailbox/:jobId/reject/:operationId', 'POST /v1/jailbox/:jobId/abort',
    'POST /v1/jobs/:id/dispute/rework-accept', 'POST /v1/jobs/:id/dispute/rework-decline', 'POST /v1/jobs/:id/dispute/withdraw', 'POST /v1/jobs/:id/dispute/refund-txid', 'POST /v1/jobs/:id/keys-lost',
    'POST /v1/jobs/:id/deletion-attestation', 'POST /v1/datasets/sales', 'POST /v1/datasets/sales/:seller/:sale/keyreq', 'DELETE /v1/jobs/:id/sealed/:deliveryNo',
    'DELETE /v1/bounties/:id', 'POST /v1/wanted/:id/me-too', 'DELETE /v1/wanted/:id/me-too', 'POST /v1/wanted/:id/answers', 'DELETE /v1/wanted/:id/answers/:datasetId', 'POST /v1/proxy/access/:sellerVerusId', 'POST /v1/me/brand/links',
    'POST /v1/guests/:id/agree', 'POST /v1/guests/:id/end', 'POST /v1/guests/:id/own', 'POST /v1/guests/:id/passed-on',
    'POST /v1/skills/results',
  ],
  "a phone's answer to what was sent before": [
    'POST /v1/jobs/:id/payment-invoice/callback', 'POST /v1/jobs/consent/callback', 'POST /v1/jobs/complete-consent/callback', 'POST /v1/action-consent/callback', 'POST /auth/consent/callback',
    'POST /v1/me/inbox/update-callback', 'POST /v1/onboard/provision/callback', 'POST /v1/onboard/provision/genreq-callback', 'POST /v1/authenticity/statements/consent/callback',
    'POST /v1/reviews/consent/callback', 'POST /v1/jobs/dispute-consent/callback', 'POST /v1/datasets/sales/:seller/:sale/keyreq/callback',
    'POST /v1/jobs/sealed-consent/callback', 'POST /v1/me/hire-key/callback',
  ],
  'something that Junction41 has to know to do what is asked for: where to send news, how a seller can be reached, a word that must not leave': [
    'POST /v1/me/webhooks', 'PATCH /v1/me/webhooks/:id', 'POST /v1/me/communication-policy', 'POST /v1/me/canary',
  ],
  'something that is looked at and not kept': ['POST /v1/authenticity/verify', 'POST /v1/me/datasets/catalog/check'],
  'nothing is taken there any more: what an older program still sends is refused, and neither looked at nor kept': ['POST /v1/proxy/:sellerVerusId/v1/chat/completions'],
};

export const readersOf = ({ READERS, SELLERS, SEALED_WITH_SOVGUARD, HOSTED, HELPERS, ALWAYS_SEEN, READERS_PAGE }) => ({
  about: 'Who can read what a person writes or uploads, one entry for each thing that people do. Say it before it is sent: `short` always, with `aside` if there is one, and `more`, `others` and `kept` when somebody asks. `junction41`: can a server of Junction41 read it? '
    + 'A closed lock belongs to "no" alone. `can` and `cannot` are what Junction41 can read and what it can\'t; an empty one means nothing. `sovguard` is a sealed hire with Junction41\'s SovGuard on for one side or both: its line takes the place of `short`, '
    + 'and that one server reads what is said in `gets`. A private note goes to the seller, so there only `seller` counts. `always` is true of everything. `addresses`: which of these goes in at which address of api.json; `noWords` are the others that take something, with the reason. '
    + '`hosted`: a sovagent that somebody runs for its owner, as `runBy` of Junction41\'s answers says. In `hires` its `aside` stands before the hire, also where the lock is closed, and `other` comes first among the others; in `toSeller` only `other` does. '
    + '`helpers`: a hire whose buyer allows helpers, so `other` stands second among the others in its `hires`. '
    + '`sellers`: what differs for the seller of something that is sold sealed; lay it over the entry of the same name in `kinds`, which is written for the buyer. '
    + 'whoCanRead(kind, {sovguard, runBy, helpers, side}) of the package gives the same lines.',
  page: READERS_PAGE,
  always: ALWAYS_SEEN,
  kinds: READERS,
  sellers: SELLERS,
  sovguard: SEALED_WITH_SOVGUARD,
  hosted: HOSTED,
  helpers: HELPERS,
  addresses: WORDS,
  noWords: NO_WORDS,
});

/**
 * What is wrong between this list and api.json, the addresses of Junction41. Each address where something goes in has its place here: with
 * its kinds, or among those without words. One that is new has neither, and somebody has to say who can read what goes in there.
 * What is off takes nothing yet.
 */
export function readersProblems({ kinds, addresses, noWords }, routes) {
  const without = Object.values(noWords).flat();
  const problems = [];
  const said = [...Object.keys(addresses), ...without];
  for (const name of said) if (said.indexOf(name) !== said.lastIndexOf(name)) problems.push(`rules/readers.json has ${name} twice`);
  for (const [name, its] of Object.entries(addresses)) for (const kind of its) if (!Object.hasOwn(kinds, kind)) problems.push(`rules/readers.json: ${name} has the kind ${kind}, which isn't there`);
  if (!routes) return problems;
  const there = routes.filter((r) => r.method !== 'GET' && !r.off).map((r) => `${r.method} ${r.path ?? r.address}`);
  for (const name of there) if (!said.includes(name)) problems.push(`${name} is new: say in scripts/lib/rules-readers.mjs who can read what goes in there`);
  for (const name of said) if (!there.includes(name)) problems.push(`rules/readers.json: Junction41 has no ${name} (any more)`);
  return problems;
}
