import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const file = name => readFileSync(new URL('../case/'+name,import.meta.url),'utf8');
const report = JSON.parse(file('results.json'));

test('the published comparison includes every single split and both control deliveries', () => {
  const bytes = Buffer.from(report.stream);
  assert.equal(report.bytes,174);
  assert.equal(bytes.length,report.bytes);
  const failures = [78,79,158,159];
  for (const end of [78,158]) assert.equal(bytes.subarray(end-1,end+2).toString(),'}\n\n');
  function verify(sample,count) {
    assert.deepEqual(sample.pieces,Array(count).fill('鲸🐋'));
    assert.equal(sample.usage,count*3);
  }
  for (const [data,original] of [[report.before,true],[report.after,false]]) {
    assert.deepEqual(data.failures,original ? failures : []);
    assert.equal(data.cuts.length,bytes.length-1);
    data.cuts.forEach((sample,i) => {
      assert.equal(sample.cut,i+1);
      verify(sample,original && failures.includes(i+1) ? 3 : 2);
    });
    verify(data.whole,2);
    verify(data.bytewise,original ? 6 : 2);
  }
});

test('both translations point to the exact client revisions and delimiter', () => {
  for (const name of ['index.html','zh.html']) {
    const page = file(name);
    for (const {revision} of [report.before,report.after]) {
      assert.ok(page.includes('/tree/'+revision));
      assert.ok(file('reproduce.mjs').includes(revision));
    }
    assert.ok(page.includes('3}}<mark>│</mark>\\n\\n'));
    assert.ok(page.includes('href="results.json"'));
  }
});
