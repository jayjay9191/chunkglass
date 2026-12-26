import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
function cli(...args) {
  const result = spawnSync(process.execPath, ['cli.mjs', ...args], {
    cwd: root, encoding: 'utf8', timeout: 15000,
  });
  assert.ifError(result.error);
  assert.equal(result.signal, null);
  assert.doesNotMatch(result.stdout + result.stderr, /SECRET|private-fixture/);
  return result;
}

function report(status, ...args) {
  const result = cli('--json', ...args);
  assert.equal(result.status, status, result.stdout + result.stderr);
  assert.equal(result.stderr, '');
  return JSON.parse(result.stdout);
}

function localFiles(t, code, input = 'private-fixture') {
  const dir = mkdtempSync(join(tmpdir(), 'chunkglass 鲸 # % '));
  const adapter = join(dir, 'SECRET adapter #1%.mjs');
  const fixture = join(dir, 'SECRET fixture.sse');
  writeFileSync(adapter, code);
  writeFileSync(fixture, input);
  t.after(() => {
    unlinkSync(adapter);
    unlinkSync(fixture);
    rmdirSync(dir);
  });
  return [adapter, fixture];
}

test('demo reports reproducible failures and exits with 1', () => {
  const full = report(1, '--demo');
  assert.deepEqual(full.failures, [22, 23, 46, 47, 'bytewise'].map(cut => ({ cut, kind: 'extra' })));
  const replay = report(1, '--demo', '--cut', '22');
  assert.equal(replay.singleCuts, 1);
  assert.equal(replay.bytewise, false);
  assert.deepEqual(replay.failures, [full.failures[0]]);
  assert.deepEqual(report(1, '--demo', '--cut', 'bytewise').failures, [full.failures.at(-1)]);
  const human = cli('--demo', '--cut', '22');
  assert.equal(human.status, 1);
  assert.match(human.stdout, /--cut 22\s+extra/);
});

test('text reports the first differing event using the browser row number', () => {
  const replay = cli('--replay', 'examples/repeated.json');
  assert.equal(replay.status, 1);
  assert.match(replay.stdout, /recorded\s+missing\s+first difference at event 2\b/);
  assert.doesNotMatch(replay.stdout, /same|DONE/);
  const sweep = cli('--demo');
  assert.match(sweep.stdout, /--cut 46\s+extra\s+first difference at event 3\b/);
  assert.match(sweep.stdout, /--cut bytewise\s+extra\s+first difference at event 2\b/);
});

test('an adapter error has no event position and JSON retains its original shape', t => {
  const files = localFiles(t, `export default chunks => {
    if (chunks.length > 2) throw Error('SECRET');
    return [chunks.length === 2 ? 'SECRET' : 'private-fixture'];
  };`);
  const run = cli(...files, '--limit', '1');
  assert.equal(run.status, 1);
  assert.match(run.stdout, /--cut 7\s+changed\s+first difference at event 1\b/);
  assert.match(run.stdout, /--cut bytewise\s+threw\n/);
  assert.deepEqual(report(1, ...files, '--limit', '1').failures, [
    { cut: 7, kind: 'changed' }, { cut: 'bytewise', kind: 'threw' },
  ]);
});

test('packaged example keeps legitimate repeated tokens', () => {
  const r = report(0, 'examples/parser.mjs', 'examples/fixture.sse', '--limit', '3');
  assert.equal(r.events, 2);
  assert.equal(r.singleCuts, 3);
  assert.equal(r.exhaustiveSingleCuts, false);
  assert.equal(r.bytewise, true);
  assert.deepEqual(r.failures, []);
});

test('accepts absolute and relative local paths with reserved URL characters', t => {
  const paths = localFiles(t, 'export async function parse(parts) { return [Buffer.concat(parts).toString()]; }');
  for (const files of [paths, paths.map(p => relative(root, p))]) {
    const r = report(0, ...files);
    assert.equal(r.events, 1);
    assert.equal(r.exhaustiveSingleCuts, true);
  }
});

test('adapter logs, raw writes, error messages, and event text stay out of diagnostics', t => {
  const paths = localFiles(t, `
    import { writeSync } from 'node:fs';
    console.log('SECRET'); writeSync(2, 'SECRET');
    process.send?.({ type: 'log', error: 'SECRET' });
    export default chunks => {
      const text = Buffer.concat(chunks).toString();
      console.error(text);
      if (chunks.length > 2) return ['SECRET'];
      if (chunks.length === 2) throw new Error(text);
      return [text];
    };
  `);
  const r = report(1, ...paths, '--limit', '1');
  assert.deepEqual(r.failures, [{ cut: 7, kind: 'threw' }, { cut: 'bytewise', kind: 'changed' }]);
  assert.equal(cli(...paths).status, 1);
});

test('out-of-range replay is rejected before loading adapter code', t => {
  const paths = localFiles(t, 'throw Error("SECRET")', 'ab');
  assert.match(report(2, ...paths, '--cut', '2').error, /Cut/);
});

test('setup failures stay private, including abnormal adapter exit', t => {
  for (const code of [
    'throw Error("SECRET");', 'export default () => { throw Error("SECRET"); }',
    'export default () => [];', 'export default 42;', 'process.exit(0);',
  ]) {
    const paths = localFiles(t, code);
    assert.equal(typeof report(2, ...paths).error, 'string');
  }
});

test('rejects invalid arguments, missing files and out-of-range fixtures', t => {
  for (const args of [
    [], ['--unknown'], ['--demo', 'SECRET'], ['--demo', '--limit', '0'],
    ['--demo', '--cut', '2.5'], ['--demo', '--cut', '62'], ['--demo', '--cut', '2', '--limit', '2'],
    ['--demo', '--cut'], ['SECRET', 'missing'], ['SECRET', 'examples/fixture.sse'],
    localFiles(t, 'export default () => ["ok"]', 'x'),
    localFiles(t, 'export default () => ["ok"]', Buffer.alloc(65537)),
  ]) assert.equal(typeof report(2, ...args).error, 'string');
});

test('minimize reports reusable recorded offsets without exposing events',t=>{
  const replay=report(1,'--minimize','--replay','examples/recorded.json');
  assert.deepEqual(replay.replay.cuts,[8,22,23,24,44,45]);
  assert.deepEqual(replay.minimized.cuts,[22]);
  const saved=cli('--replay','examples/recorded.json','--minimize');
  assert.match(saved.stdout,/7 .*2 chunks.*--cuts 22\b/);
  assert.doesNotMatch(saved.stdout,/Hello|DONE/);
  const files=localFiles(t,"export default chunks=>[chunks.some(c=>c.length===3)?'SECRET':'private-fixture']");
  const reduced=report(1,'--cuts','3,4,5','--minimize',...files);
  assert.deepEqual(reduced.minimized.cuts,[3]);
  assert.equal(report(0,'--minimize','--replay','examples/recorded.json','--adapter','examples/parser.mjs').minimized,undefined);
  for(const args of [['--demo'],['--demo','--cut','22'],['--replay','examples/byte-22.json'],
    ['--demo','--cuts','22','--minimize']]) assert.equal(cli('--minimize',...args).status,2);
});
