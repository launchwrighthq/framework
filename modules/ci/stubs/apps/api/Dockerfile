# syntax=docker/dockerfile:1
# The image of one Node app: one image per app. `lw ci workflows` writes
# this file to `<app path>/Dockerfile` for each app of runtime node, and the project owns the file
# after that. The build context is the repository root. The images and deploy workflows pass the
# stamp and LW_APP_PATH, the folder of the app, as build args. The kernel reads the four LW_* stamp
# variables at boot. The `start` script of the app's package.json starts the default process. The
# deploy service sets the command of each other process. The install runs before the copy of the
# source, so a code change keeps the dependency layer.

# The files that `npm ci` reads. Each package.json keeps only its install scripts and the scripts
# that they call, so an edit of another script keeps the dependency layer too. The root folder
# patches/ is here for a tool such as patch-package. An install script that reads another project
# file, or the patches/ folder of a workspace, needs a COPY of it in this stage. patch-package passes
# with no folder, so a missing COPY gives a green build with the unpatched package.
FROM node:22-slim AS manifests
ARG LW_APP_PATH
RUN test -n "$LW_APP_PATH" || { echo 'build arg LW_APP_PATH is required, for example apps/api' >&2; exit 1; }
WORKDIR /manifests
COPY --parents package.json package-lock.json .npmr[c] **/package.json vendo[r] patche[s] ./
RUN node <<'EOF'
const { existsSync, readFileSync, writeFileSync } = require('node:fs');
const sorted = (value) => {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return value;
  return Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1)));
};
// The lockfile names each workspace by its folder, and the root by an empty name.
const { packages = {} } = JSON.parse(readFileSync('package-lock.json', 'utf8'));
const files = Object.keys(packages)
  .map((folder) => (folder === '' ? 'package.json' : `${folder}/package.json`))
  .filter((file) => !/(^|\/)node_modules\//.test(file) && !file.startsWith('vendor/') && existsSync(file));
const manifests = files.map((file) => [file, JSON.parse(readFileSync(file, 'utf8'))]);
const scripts = manifests.flatMap(([, manifest]) => Object.entries(manifest.scripts ?? {}));
// A script calls another one when its command holds the name as a word, in the same manifest or in
// another one. The word gen:* calls each script that starts with gen:, and *:gen calls every script.
const calls = (command, name) => command.split(/[\s;&|<>"'`()]+/).some((word) => {
  const start = word.split(/[*{!]/)[0];
  if (start === word) return name === word;
  return start === '' ? word.startsWith('*') : name.startsWith(start);
});
// `npm ci` also runs `prepublish` and `dependencies` of the root manifest.
const kept = new Set(['install', 'prepare', 'prepublish', 'dependencies']);
const isKept = (name) => kept.has(name) || kept.has(name.replace(/^(pre|post)/, ''));
for (let before = 0; before < kept.size; ) {
  before = kept.size;
  const commands = scripts.filter(([name]) => isKept(name)).map(([, command]) => command);
  for (const [name] of scripts) if (commands.some((command) => calls(command, name))) kept.add(name);
}
for (const [file, manifest] of manifests) {
  manifest.scripts = Object.fromEntries(Object.entries(manifest.scripts ?? {}).filter(([name]) => isKept(name)));
  for (const key of Object.keys(manifest)) if (/^scripts$|dependencies$/i.test(key)) manifest[key] = sorted(manifest[key]);
  writeFileSync(file, JSON.stringify(sorted(manifest)));
}
EOF

FROM node:22-slim
WORKDIR /app
COPY --from=manifests /manifests ./
RUN npm ci
COPY --exclude=vendor . .
# `npm ci` skips the command of a workspace, because its `bin` file comes with the source. This adds
# the missing links and the execute bits. npm runs `prepare` in spite of --ignore-scripts, so the
# script shell is a command that does nothing, and no install script runs again.
RUN npm rebuild --ignore-scripts --script-shell=/bin/true
ARG LW_APP_PATH
ARG LW_VERSION
ARG LW_RELEASE
ARG LW_COMMIT
ARG LW_BUILT_AT
ENV LW_VERSION=$LW_VERSION LW_RELEASE=$LW_RELEASE LW_COMMIT=$LW_COMMIT LW_BUILT_AT=$LW_BUILT_AT LW_APP_PATH=$LW_APP_PATH NODE_ENV=production
CMD ["sh", "-c", "exec npm start --workspace \"$LW_APP_PATH\""]
