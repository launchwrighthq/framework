// Rewrites an unpacked GramJS package onto the API schema of a TDLib commit: the schema text, LAYER,
// the manifest, the sample API hashes and PATCHES.md. gramjs-layer.sh runs it and then generates the types again.
//   node tools/vendor/gramjs-layer-patch.mjs <package folder> <td schema> <td commit> <layer> <version>
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';

const NAME = '@launchwrighthq/gramjs';
const FIRST_TYPE = 'inputPeerEmpty#';
/** The files whose samples hold a made-up API hash that a secret scanner reports as a key. */
const SAMPLE_FILES = ['README.md', 'client/TelegramClient.d.ts', 'client/TelegramClient.js'];

class PatchError extends Error {}

/** The header of GramJS: the types that it declares before the first API constructor. */
function gramjsHeader(text) {
  const at = text.indexOf(`\n${FIRST_TYPE}`);
  if (at < 0) throw new PatchError(`the GramJS schema has no ${FIRST_TYPE} line`);
  return text.slice(0, at + 1);
}

/** The API types and functions of TDLib, without its own header of builtins and old types. */
function tdBody(text) {
  const mark = '---types---\n';
  const at = text.indexOf(mark);
  if (at < 0) throw new PatchError('the TDLib schema has no ---types--- line');
  const body = text.slice(at + mark.length).replace(/^\n+/, '');
  if (!body.startsWith(FIRST_TYPE)) throw new PatchError(`the TDLib types do not start with ${FIRST_TYPE}`);
  return body;
}

function patches({ base, version, layer, commit }) {
  return `# ${NAME} ${version}

GramJS ${base} (npm package \`telegram\`), on API layer ${layer}. GramJS is MIT licensed. Its LICENSE
file is unchanged.

1. \`tl/apiTl.js\` holds the header of GramJS, then the types and functions of
   \`td/generate/scheme/telegram_api.tl\` of tdlib/td ${commit},
   without the header of TDLib.
2. \`tl/static/api.tl\` and \`tl/static/schema.tl\` are new. They hold the text of \`tl/apiTl.js\` and
   \`tl/schemaTl.js\`, which the type generator reads.
3. \`tl/AllTLObjects.js\` sets \`LAYER = ${layer}\`, the \`MTPROTO_LAYER\` of that commit.
4. \`tl/types-generator/generate.js\` wrote \`tl/api.d.ts\` again.
5. \`package.json\` has the name \`${NAME}\`, the version ${version}, the repository that builds
   the package, and \`publishConfig\`.
6. The samples in ${SAMPLE_FILES.map((f) => `\`${f}\``).join(', ')}
   show \`YOUR_API_HASH\` in place of a made-up hash. No code changes.

No other file differs from \`telegram@${base}\`. \`tools/vendor/gramjs-layer.sh\` of
launchwrighthq/framework builds the package.
`;
}

const [pkg, schemaFile, commit, layer, version] = process.argv.slice(2);
if (!version) throw new PatchError('usage: gramjs-layer-patch.mjs <package folder> <td schema> <td commit> <layer> <version>');
const require = createRequire(import.meta.url);

const schema = gramjsHeader(require(join(pkg, 'tl/apiTl.js'))) + tdBody(readFileSync(schemaFile, 'utf8'));
if (/[`\\]|\$\{/.test(schema)) throw new PatchError('the schema holds a character that a template literal reads');
writeFileSync(join(pkg, 'tl/apiTl.js'), `"use strict";\nmodule.exports = \`${schema}\`;\n`);
mkdirSync(join(pkg, 'tl/static'), { recursive: true });
writeFileSync(join(pkg, 'tl/static/api.tl'), schema);
writeFileSync(join(pkg, 'tl/static/schema.tl'), require(join(pkg, 'tl/schemaTl.js')));

const objects = join(pkg, 'tl/AllTLObjects.js');
const before = readFileSync(objects, 'utf8');
const after = before.replace(/exports\.LAYER = \d+;/, `exports.LAYER = ${Number(layer)};`);
if (after === before) throw new PatchError('tl/AllTLObjects.js has no LAYER line to change');
writeFileSync(objects, after);

for (const name of SAMPLE_FILES) {
  const file = join(pkg, name);
  const text = readFileSync(file, 'utf8');
  const changed = text.replace(/(apiHash ?[:=] ?)"[0-9a-z]+"/g, '$1"YOUR_API_HASH"');
  if (changed === text) throw new PatchError(`${name} has no sample API hash to change`);
  writeFileSync(file, changed);
}

const manifestFile = join(pkg, 'package.json');
const manifest = JSON.parse(readFileSync(manifestFile, 'utf8'));
const base = manifest.version;
manifest.name = NAME;
manifest.version = version;
manifest.repository = { type: 'git', url: 'git+https://github.com/launchwrighthq/framework.git', directory: 'tools/vendor' };
manifest.publishConfig = { registry: 'https://registry.npmjs.org/', access: 'public' };
writeFileSync(manifestFile, `${JSON.stringify(manifest, null, 2)}\n`);
writeFileSync(join(pkg, 'PATCHES.md'), patches({ base, version, layer, commit }));
console.log(`patched GramJS ${base} to layer ${layer}: ${schema.split('\n').length} schema lines`);
