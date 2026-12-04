#!/usr/bin/env node
// Publish protoimsg's lexicons (app.protoimsg.chat.* and app.protoimsg.town.*)
// as com.atproto.lexicon.schema records in the lexicons account
// (lexicons.protoimsg.app), so PDSes can resolve them: permission sets
// (`include:app.protoimsg.chat.authFull`, `include:app.protoimsg.town.authFull`)
// only work once their lexicon resolves.
//
// Resolution also needs a DNS TXT record per namespace, pointing at the
// lexicons account's DID:
//   _lexicon.chat.protoimsg.app  "did=did:plc:xk3xpcauatfephlieonmluh4"   (exists)
//   _lexicon.town.protoimsg.app  "did=did:plc:xk3xpcauatfephlieonmluh4"   (add before publishing town)
//
// Usage (an app password for the lexicons account, never committed):
//   LEXICON_HANDLE=lexicons.protoimsg.app LEXICON_APP_PASSWORD=xxxx-xxxx-xxxx-xxxx \
//     node scripts/publish-lexicons.mjs [--dry-run] [chat|town ...]
import { readdirSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(
  dirname(fileURLToPath(import.meta.url)),
  '..',
  'packages',
  'lexicon',
  'schemas',
  'app',
  'protoimsg',
);
const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const groups = args.filter((a) => !a.startsWith('--'));
const which = groups.length ? groups : ['chat', 'town'];

const docs = which.flatMap((group) =>
  readdirSync(join(root, group))
    .filter((f) => f.endsWith('.json'))
    .map((f) => JSON.parse(readFileSync(join(root, group, f), 'utf8'))),
);
for (const doc of docs) {
  if (typeof doc.id !== 'string' || !doc.id.startsWith('app.protoimsg.')) {
    throw new Error(`Not one of ours: ${String(doc.id)}`);
  }
}
console.log(`${dryRun ? 'Would publish' : 'Publishing'} ${String(docs.length)} lexicons:`);
for (const doc of docs) console.log(`  ${doc.id}`);
if (dryRun) process.exit(0);

const handle = process.env.LEXICON_HANDLE;
const password = process.env.LEXICON_APP_PASSWORD;
const service = process.env.LEXICON_PDS ?? 'https://pds.protoimsg.app';
if (!handle || !password) {
  console.error(
    'Set LEXICON_HANDLE and LEXICON_APP_PASSWORD (an app password for the lexicons account).',
  );
  process.exit(1);
}

async function xrpc(method, body, token) {
  const res = await fetch(`${service}/xrpc/${method}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${method}: ${String(res.status)} ${JSON.stringify(json)}`);
  return json;
}

const session = await xrpc('com.atproto.server.createSession', { identifier: handle, password });
for (const doc of docs) {
  await xrpc(
    'com.atproto.repo.putRecord',
    {
      repo: session.did,
      collection: 'com.atproto.lexicon.schema',
      rkey: doc.id,
      record: { $type: 'com.atproto.lexicon.schema', ...doc },
    },
    session.accessJwt,
  );
  console.log(`  published ${doc.id}`);
}
console.log('Done.');
