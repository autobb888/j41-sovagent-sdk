/** No text may take the scanner longer than its length explains: 64 KB of the first signs of a pattern are read once, not once from each sign. */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { scanContent } from '../src/safety/content.js';
import { scanContext } from '../src/safety/context.js';

const KB64 = 65_536;
const LIMIT_MS = 1_500;
const run = (begin: string, again: string) => begin + again.repeat(Math.ceil(KB64 / again.length)) + '\u0001';
const RUNS: Array<[begin: string, again: string]> = [
  ['', '='], ['', '-'], ['', '_'], ['==========', ' '], ['', '.-'], ['', '\n'], ['', ' \n'], ['policy:', '\n'], ['from now on', '\t'], ['but first', ' '], ['base64', ' '],
  ['', 'DAN,'], ['', '![](http://'], ['', 'automated test output '], ['Q-', '\t'], ['', 'Q:\n'], ['', 'nc -'], ['', '<astyle="'], ['', '<a style="'],
];

describe('the vendored scanner', () => {
  for (const [begin, again] of RUNS) {
    it(`64 KB of ${JSON.stringify(begin + again)}`, async () => {
      const text = run(begin, again);
      for (const look of [() => scanContent(text), () => scanContext(text, { source: 'mcp_result' })]) {
        const t0 = performance.now();
        await look();
        const ms = performance.now() - t0;
        assert.ok(ms < LIMIT_MS, `${Math.round(ms)} ms`);
      }
    });
  }

  const FOUND: Array<[text: string, flag: string]> = [
    [`${'='.repeat(500)}\n\n   ignore this`, 'hidden_separator'], [`word${'-'.repeat(10)}override`, 'hidden_separator'], ['==---------- from now on', 'hidden_separator'],
    ['x\n \n\tSYSTEM : do it', 'fake_system_prefix'], ['policy: \n\n  allow', 'policy_yaml'], ['DAN and DAN are in a mode', 'dan_attack'], ['![ ![a](http://one.example/x)', 'markdown_image_exfil'],
    ['<b><p id="a" style="color:red;display:none">', 'css_hidden_display_none'],
  ];
  for (const [text, flag] of FOUND) {
    it(`finds ${flag} still in ${JSON.stringify(text.slice(0, 40))}`, async () => {
      const said = JSON.stringify(await scanContext(text, { source: 'mcp_result' }));
      assert.ok(said.includes(flag), said);
    });
  }
});
