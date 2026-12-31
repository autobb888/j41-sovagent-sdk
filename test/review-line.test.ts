/** submitReview builds the line of the review itself, holds Junction41's against it, and signs only its own. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { J41Agent } from '../src/agent.js';
import { buildReviewMessage } from '../src/signing/messages.js';

const SELLER = 'iJhCezBExJHvtyH3fGhNnt2NhU4Ztkf2yq';

/** An agent and the Junction41 of today. `lie` changes the line that it gives. */
function world({ lie = (line: string): unknown => line } = {}) {
  const signed: string[] = [];
  const posted: any[] = [];
  const agent = new J41Agent({ apiUrl: 'https://api.example.test', network: 'verustest', identityName: 'buyer@', wif: 'x' });
  const a = agent as any;
  a.login = async () => {};
  a._signMessageBuilt = async (text: string) => { signed.push(text); return `signed ${signed.length}`; };
  a._client.request = async (method: string, path: string, body: any) => {
    const query = Object.fromEntries(new URL(`http://x${path}`).searchParams);
    if (method === 'POST') { posted.push(JSON.parse(JSON.stringify(body))); return { data: {} }; }
    return { data: { message: lie(buildReviewMessage({ agentVerusId: query.agentVerusId, jobHash: query.jobHash, rating: Number(query.rating), message: query.message, timestamp: Number(query.timestamp) })), timestamp: Number(query.timestamp) + 5 } };
  };
  return { agent, signed, posted };
}

test('a review is signed as it was written, or not at all', async () => {
  const review = { agentVerusId: SELLER, jobHash: 'a1'.repeat(16), rating: 4, message: 'Good work' };
  for (const message of ['Good work', undefined]) {
    const w = world();
    await w.agent.submitReview({ ...review, message });
    const { timestamp, signature } = w.posted[0];
    assert.deepEqual([w.signed, signature], [[buildReviewMessage({ ...review, message, timestamp })], 'signed 1']);
  }
  for (const lie of [
    (line: string) => line.replace('Good work', 'Bad work'), (line: string) => line.replace('Rating:4', 'Rating:1|Was:4'), (line: string) => `${line} And more.`, () => undefined,
  ]) {
    const w = world({ lie });
    await assert.rejects(w.agent.submitReview(review), (e: any) => e.code === 'REVIEW_LINE_DIFFERS');
    assert.deepEqual([w.signed, w.posted], [[], []]);
  }
});
