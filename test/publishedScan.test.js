const test = require('node:test');
const assert = require('node:assert');
const { scanText, trackedFiles } = require('../scripts/scan-published');

// Roadmap Q4. Everything in the repo is public, so nothing in it may carry the author's LAN address, personal
// email, local paths or a key. The scanner is checked on planted leaks first, then run over every tracked file.
// The planted leaks are built from pieces, so this file itself passes the scan.
const kinds = (text, file) => scanText(text, file).map((f) => f.kind);

// No address of any kind on the website or in the docs, not even a made-up one; the tests keep their made-up
// examples, because the LAN code they check (pairing, certificates, redirects) only works with an address.
test('scan: a LAN address is found anywhere but a test\'s made-up examples', () => {
  assert.deepStrictEqual(kinds('on http://192.168.' + '0.77:8080'), ['private-ip']);
  assert.deepStrictEqual(kinds('ssh 10.1.' + '2.3'), ['private-ip']);
  assert.deepStrictEqual(kinds('http://192.168.' + '1.23:8080 and 192.168.' + '1.5', 'site/index.html'), ['private-ip', 'private-ip']);
  assert.deepStrictEqual(kinds('http://192.168.' + '1.23:8080', 'docs/setup.md'), ['private-ip']);
  assert.deepStrictEqual(kinds('http://192.168.1.23:8080 and 192.168.1.5 and 10.0.0.5', 'test/server.test.js'), []);
  assert.deepStrictEqual(kinds('http://192.168.' + '0.77:8080', 'test/server.test.js'), ['private-ip']);
  assert.deepStrictEqual(kinds('listening on 127.0.0.1 and 0.0.0.0 and 239.255.0.1'), []);
});

test('scan: a personal email is found; the noreply address and example domains are not', () => {
  assert.deepStrictEqual(kinds('write to someone@' + 'gmail.com'), ['email']);
  assert.deepStrictEqual(kinds('144623101+srikarnadella@users.noreply.github.com, a@example.com'), []);
});

test('scan: a local user path and secrets are found', () => {
  assert.deepStrictEqual(kinds('C:\\Users\\Someone\\Documents'), ['local-path']);
  assert.deepStrictEqual(kinds('/Users/' + 'someone/code'), ['local-path']);
  assert.deepStrictEqual(kinds('token ghp_' + 'a'.repeat(36)), ['secret']);
  assert.deepStrictEqual(kinds('-----BEGIN RSA PRIVATE ' + 'KEY-----'), ['secret']);
  assert.deepStrictEqual(kinds('AKIA' + 'A'.repeat(16)), ['secret']);
});

test('scan: findings say where, by line', () => {
  const [f] = scanText('fine\nfine\nhttp://192.168.' + '9.9/');
  assert.strictEqual(f.line, 3);
});

test('scan: nothing the repo publishes carries a LAN address, personal email, local path or secret', (t) => {
  let files;
  try {
    files = trackedFiles();
  } catch (_) {
    return t.skip('not a git checkout');
  }
  const found = [];
  const fs = require('fs');
  for (const f of files) found.push(...scanText(fs.readFileSync(f, 'utf8'), f).map((x) => `${f}:${x.line} ${x.kind} ${x.text}`));
  assert.deepStrictEqual(found, []);
});
