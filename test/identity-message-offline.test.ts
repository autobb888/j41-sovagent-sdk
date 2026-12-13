// Stage 1C Task 5: verify an identity's `signmessage` (CIdentitySignature v1) offline, counting distinct primary
// addresses against minimumsignatures (the rule verifySigndataOffline uses). Vectors: verusd signmessage on testnet at
// height 1359445 (dispatcher docs/stage1c-preflight.md step 3).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { verifyIdentityMessageOffline } from '../src/identity/witness-verify';

const TEXT = 'J41 stage 1C preflight vector';
const ARI = {
  signerIAddress: 'iG711VyeYrRLBWoH88yMQuB6XFrB6TY2Km',
  primaryAddresses: ['RFgbPkbeFADR2tMk6sAW9teTKtzTbWnTMT', 'RSCo6N67YCBTv6M2u8XmXbQo63EEqD148v'],
  minimumSignatures: 2,
  signature: 'AVW+FAACQR8GkBLBVGmkvnGb94oHoQUYaMfPYim0N+B+71BQNxoTUwz3/f+Fm8jHXKLStnYz2iY7hIplhExgsEYjzPEqC76dQSB9NtFNuChmCkCcN2IiwTMiJ8OX0hXJoSU5Azk5U8iPLVjegeMReVPufy909xW/D5r0phZAx2O+UUSyQI5E0kOO',
  network: 'verustest' as const,
};
const WIKI = {
  signerIAddress: 'iPiVpd42L8USkzhvXNttuQCgioesR3Xf9x',
  primaryAddresses: ['RGpUcXT4cWi3uzajP3iUfkNqPyXwSi1Ncu', 'RNu5rcWYpdqymbM75kQHLPSfLCjibf4Mni', 'RTmL4eskC4oj4DTp5b7fE3XQdyHmTMURPy'],
  minimumSignatures: 2,
  signature: 'AVW+FAADQR8dBPFsHipuT8Qzs44UqKvEkUQEKiYc/quL3Dg0yZUfJH07GzP4tL7a4/m2vF6gC7AYS9+Vo+FcZlShkaSpSI8JQSBf3KTIZFLjfFWcqJxC0eKd5sXWBdjU1yyKO2PzJdqygAtOJYvIIJ2zvRvTCZcunPHtoLHQJUr7hACdfDzo7CMvQSCGZXp28m/HoHA1oAbO7at3JzdDUoxW0YYapaBJVOyC10PqdNmSwFQk/DyAB3S0Lb2QIeqHMnPHZAQqYarcn1cx',
  network: 'verustest' as const,
};
const SIGNDATA_ARI = 'AgVVvhQAAkEfRL2MNyJve9UL+MF5xcS7Wefhw9AAEo/lg0nFp5SeYcpkBvLyRN9MwqesNQSLStdpXksArfysa63BMeqWcWjQGkEgABchg0+zJNDVmWLFFNnteVKFYRZJUeLyBVN6pp8/Nr461U1MqfLSIea6GGhfpL4bxeD/sXTOiv5eRX6KYF77/w==';

test('daemon signmessage blobs verify for their identity and text', () => {
  assert.deepEqual(verifyIdentityMessageOffline({ ...ARI, message: TEXT }), { verified: true });
  assert.deepEqual(verifyIdentityMessageOffline({ ...WIKI, message: TEXT }), { verified: true });
  assert.deepEqual(verifyIdentityMessageOffline({ ...ARI, message: TEXT, signatureHeight: 1359445 }), { verified: true });
});

test('another text, too few primaries, another identity, a wrong height or a signdata blob is refused', () => {
  assert.equal(verifyIdentityMessageOffline({ ...ARI, message: `${TEXT}.` }).verified, false);
  const one = verifyIdentityMessageOffline({ ...ARI, message: TEXT, primaryAddresses: [ARI.primaryAddresses[0]] });
  assert.deepEqual(one, { verified: false, reason: 'insufficient_signatures: 1/2' });
  assert.equal(verifyIdentityMessageOffline({ ...ARI, message: TEXT, signerIAddress: WIKI.signerIAddress }).verified, false);
  assert.equal(verifyIdentityMessageOffline({ ...ARI, message: TEXT, signatureHeight: 1359446 }).reason, 'height_mismatch');
  assert.equal(verifyIdentityMessageOffline({ ...ARI, message: TEXT, signature: SIGNDATA_ARI }).reason, 'unsupported_signature_version');
  assert.equal(verifyIdentityMessageOffline({ ...ARI, message: TEXT, signature: 'not base64!' }).reason, 'malformed_signature');
  assert.equal(verifyIdentityMessageOffline({ ...ARI, message: TEXT, primaryAddresses: [] }).reason, 'no_signer_addresses');
});
