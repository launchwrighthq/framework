import { describe, expect, it } from 'vitest';
import { copyPattern, dockerCopies, dockerInstructions, dockerLayerFindings, isManifestFile, withAppPath } from '../../../src/index.mts';
import { sweep } from '../../../src/testing/sweep.mts';

const FILES = [
  'package.json',
  'package-lock.json',
  'pyproject.toml',
  'requirements.txt',
  'requirements/dev.txt',
  'setup.py',
  'LICENSE',
  '.npmrc',
  '.nvmrc',
  'VERSION',
  'server.ts',
  'src/index.ts',
  'src/[id].ts',
  'src/notes.md',
  'apps/api/package.json',
  'apps/api/tsconfig.json',
  'apps/api/src/main.mts',
  'packages/db/package.json',
  'packages/db/pyproject.toml',
  'fonts/a.ttf',
  'patches/left-pad.patch',
  'tools/check-npm.mjs',
  'tools/vendor/x.txt',
  'vendor/kit/kit.py',
];
/** Each path of `files` and each folder that holds one, with true for a folder. */
const tree = (files: readonly string[]): Map<string, boolean> =>
  new Map(files.flatMap((file) => file.split('/').map((_, i, parts) => [parts.slice(0, i + 1).join('/'), i < parts.length - 1] as const)));
const matcher = (files: readonly string[]) => (source: string) =>
  [...tree(files)].filter(([path]) => path === source || copyPattern(source)?.test(path) === true).map(([path, folder]) => ({ path, folder }));
const findings = (text: string, files: readonly string[] = FILES) => dockerLayerFindings(text, { matches: matcher(files) });
/** Each finding as `rule line<cause`. */
const short = (...lines: string[]): string[] => findings(lines.join('\n')).map((f) => `${f.rule.slice('image.'.length)} ${f.line}<${f.causeLine}`);

const INSTALLS = [
  'npm ci',
  'npm install',
  'npm i --omit=dev',
  'npm --prefix web ci',
  'pnpm install --frozen-lockfile',
  'pnpm --dir apps/site install',
  "pnpm --filter '@demo/api...' install",
  'yarn install',
  'yarn --frozen-lockfile',
  'corepack pnpm install',
  'uv sync --frozen',
  'uv --project apps/api sync',
  'uv pip install -r requirements.txt',
  'uv pip sync requirements.txt',
  'pip install -r requirements.txt',
  'pip3 install --no-cache-dir .',
  'python -m pip install fastapi',
  '--mount=type=cache,target=/root/.npm npm ci',
  'cd web && npm ci',
  'set -eux; if [ -f x ]; then npm ci; fi',
  'NODE_ENV=production npm ci',
  'sh -c "cd web && npm ci"',
  '["npm", "ci"]',
  'npm install -g pnpm && pnpm install',
  'apt-get update \\\n  # the lockfile\n  && npm ci',
  '<<EOF\nset -e\nnpm ci\nEOF',
  'bash <<EOF\nnpm ci\nEOF',
  'timeout 600 npm ci',
  'timeout -k 5 --signal=KILL 10m npm ci',
  'nice -n 10 npm ci',
  'nice npm ci',
  'sudo -u node npm ci',
  'nohup timeout 600 uv sync',
  'npm install typescript',
  'pip install awscli',
  'pip install -c constraints.txt awscli',
  'npm ci --only production',
  'command npm ci',
  'npm install --global=false',
];

const OTHER_COMMANDS = [
  'npm install -g pnpm',
  'npm install -g "$(node -p "require(\'./package.json\').packageManager")"',
  'npm run install-assets',
  'npm cache clean --force',
  'pnpm --filter @demo/api build',
  'corepack enable && corepack prepare pnpm@11.15.1 --activate',
  'yarn build',
  'yarn --version',
  'uv export --frozen --no-dev',
  'uv venv /app/.venv',
  'uv run demo',
  'pip install --no-cache-dir uv==0.11.30',
  'pip install -c constraints.txt uv',
  'pip install --extra-index-url https://example.com/simple uv',
  'command -v yarn || npm i -g yarn',
  'command -V yarn',
  'npm install --global=true pnpm',
  'npm install --location global pnpm',
  'timeout 600 npm run build',
  'python -m pip install --upgrade pip',
  'echo "npm ci"',
  'true # npm ci',
  'apt-get install -y ffmpeg',
  'cat <<EOF > /notes\nnpm ci\nEOF',
  'python <<EOF\nnpm ci\nEOF',
  '<<EOF\n#!/usr/bin/env python\nnpm ci\nEOF',
];

const SOURCES = ['.', './', '/', 'src', './src/', 'package.json src', 'apps/api', '*', 'apps/*', 'apps/*/src', '**', '*.*', '$LW_APP_PATH', '${LW_APP_PATH}/src', 'tools/vendor', '[s]rc'];
const GLOB_SOURCES = ['$LW_APP_PATH/../shared', '$LW_APP_PATH/src/*.ts', 'src/*.ts', 'package.json **/*.ts', 'tools/*.mjs', 'pack*', 'patches src'];

const OTHER_COPIES = [
  'package.json package-lock.json* ./.npmr[c]',
  'package*.json',
  'tools/check-npm.mjs',
  'VERSION',
  'vendor',
  'vendor/kit',
  'vendo[r]',
  'vendor/kit/$KIT_VERSION',
  'vendor*',
  '--parents apps/*/package.json packages/*/package.json',
  '--parents **/pyproject.toml',
  'requirements*.txt requirements/*.txt',
  'apps/*/tsconfig.json fonts/*.ttf',
  'package.jso*',
  'LICENSE*',
  '.nvmrc*',
  '.npmrc*',
  'src/*.md',
  'tools/check-npm.mjs*',
  'tools/check-npm.mj[s]',
  'src/[id].ts',
  '**/setup.py',
  'missing',
  'missing/*',
  'missing*',
  'patches',
  'patches/*',
  'patche[s]',
  'patches/$NAME',
  '$LW_APP_PATH/pyproject.toml',
  '--from=build /app/src',
  '--from=manifests /manifests/',
];

describe('dockerInstructions', () => {
  it('joins continuations over comment and blank lines, and keeps the start line', () => {
    const text = '# syntax=docker/dockerfile:1\n\nFROM node:22\nRUN apt-get update \\\n  # a comment\n\n  && npm ci\n  # last\nCOPY . .\n';
    expect(dockerInstructions(text)).toEqual([
      { line: 3, text: 'FROM node:22' },
      { line: 4, text: 'RUN apt-get update   && npm ci' },
      { line: 9, text: 'COPY . .' },
    ]);
  });

  it('leaves out heredoc bodies, with a quoted end word, tabs and two heredocs in one line', () => {
    const text = "RUN <<'EOF'\nCOPY . .\nEOF\nCOPY <<A <<-B /etc/\nRUN one\nA\nRUN two\n\tB\nUSER node";
    expect(dockerInstructions(text)).toEqual([
      { line: 1, text: "RUN <<'EOF'" },
      { line: 4, text: 'COPY <<A <<-B /etc/' },
      { line: 9, text: 'USER node' },
    ]);
  });

  it('takes no quoted text and no here-string for a heredoc', () => {
    expect(dockerInstructions('RUN echo "a <<EOF b" && cat <<<x\nUSER node').map((i) => i.line)).toEqual([1, 2]);
  });

  it('reads the escape directive and Windows line ends', () => {
    expect(dockerInstructions('# escape=`\r\nFROM node\r\nRUN a `\r\n && b\r\nCOPY x C:\\\r\nUSER node')).toEqual([
      { line: 2, text: 'FROM node' },
      { line: 3, text: 'RUN a  && b' },
      { line: 5, text: 'COPY x C:\\' },
      { line: 6, text: 'USER node' },
    ]);
  });
});

describe('dockerCopies', () => {
  it.each([
    ['COPY . .', ['.']],
    ['COPY ./ /app', ['.']],
    ['copy ./src/ package.json ./', ['src', 'package.json']],
    ['ADD --chown=node:node --link a b /x/', ['a', 'b']],
    ['COPY ["a dir/", "./b", "/x"]', ['a dir', 'b']],
    ['COPY "a dir" /x', ['a dir']],
    ['COPY --parents ./apps/./*/package.json ./', ['apps/*/package.json']],
    ['COPY /src ../lib /x/', ['src', 'lib']],
    ['COPY $LW_APP_PATH/ ./', ['$LW_APP_PATH']],
    ['ADD https://example.com/a.tgz /x/', ['https://example.com/a.tgz']],
    ['COPY <<EOF a.txt /x/\nbody\nEOF', ['a.txt']],
    ['COPY a \\\n  # why\n  b \\\n  /x/', ['a', 'b']],
  ])('reads the sources of %j', (text, sources) => {
    expect(dockerCopies(text)).toEqual([{ line: 1, sources }]);
  });

  it('keeps a parent step after a build arg, whose value can hold several segments', () => {
    expect(dockerCopies('COPY $LW_APP_PATH/../shared/ /../${LW_APP_PATH}/src ./')).toEqual([{ line: 1, sources: ['$LW_APP_PATH/../shared', '${LW_APP_PATH}/src'] }]);
  });

  it('names the stage of a copy between stages', () => {
    expect(dockerCopies('FROM a\nCOPY --from=build --chown=node /app/dist/ ./dist')).toEqual([{ line: 2, sources: ['/app/dist'], from: 'build' }]);
  });
});

describe('withAppPath', () => {
  it('replaces each form of the build arg and no longer name', () => {
    expect(withAppPath('$LW_APP_PATH/a ${LW_APP_PATH}/b ${LW_APP_PATH:-x}/c $LW_APP_PATHS', 'apps/$&')).toBe('apps/$&/a apps/$&/b apps/$&/c $LW_APP_PATHS');
  });
});

describe('isManifestFile', () => {
  it('takes a manifest or a lockfile in each folder, and no other file', () => {
    const names = ['package.json', 'apps/api/package.json', 'packages/db/setup.py', 'requirements-dev.txt', 'uv.lock', '.npmrc', 'tsconfig.json', 'setup.py/x', 'src/index.ts'];
    expect(names.filter(isManifestFile)).toEqual(names.slice(0, 6));
  });
});

describe('dockerLayerFindings: installs', () => {
  it('counts each command that installs dependencies', async () => {
    await sweep(INSTALLS, (run) => {
      expect(short('FROM base', 'COPY . .', `RUN ${run}`)).toEqual(['layer-order 3<2']);
    });
  });

  it('does not count a tool install or another command', async () => {
    await sweep(OTHER_COMMANDS, (run) => {
      expect(short('FROM base', 'COPY . .', `RUN ${run}`)).toEqual([]);
    });
  });

  it('judges only the first install of a package manager against a copy of source', () => {
    expect(short('FROM base', 'COPY uv.lock ./', 'RUN uv pip install -r r.txt', 'COPY . .', 'RUN uv sync', 'RUN pip install .')).toEqual([]);
    expect(short('FROM base', 'COPY . .', 'RUN uv sync', 'RUN uv sync')).toEqual(['layer-order 3<2']);
  });

  it('judges each package manager on its own', () => {
    expect(short('FROM base', 'COPY package.json ./', 'RUN npm ci', 'COPY src ./src', 'RUN uv sync && pnpm install')).toEqual(['layer-order 5<4', 'layer-order 5<4']);
  });

  it('does not count a tool install as the first install', () => {
    expect(short('FROM base', 'RUN pip install uv', 'COPY . .', 'RUN uv sync')).toEqual(['layer-order 4<3']);
  });

  it('does not count an install of named packages as the first install', () => {
    expect(short('FROM base', 'RUN pip install awscli "boto3>=1"', 'COPY . .', 'RUN pip install -r requirements.txt')).toEqual(['layer-order 4<3']);
    expect(short('FROM base', 'RUN npm install @demo/tool', 'COPY . .', 'RUN npm ci')).toEqual(['layer-order 4<3']);
    expect(short('FROM base', 'RUN pip install --extra-index-url https://example.com/simple torch', 'COPY . .', 'RUN pip install -r requirements.txt')).toEqual(['layer-order 4<3']);
    expect(short('FROM base', 'RUN pip install awscli', 'COPY requirements.txt ./', 'RUN pip install -r requirements.txt', 'COPY . .', 'RUN pip install .')).toEqual([]);
    expect(short('FROM base', 'COPY . .', 'RUN pip install awscli', 'RUN uv sync', 'RUN pip install rich')).toEqual(['layer-order 3<2', 'layer-order 4<2']);
  });

  it('counts an install of a file, a folder or a manifest as the first install', async () => {
    const python = ['pip install .', 'pip install -e .[dev]', 'pip install vendor/kit/kit-1.0.0.whl', 'pip install -r requirements.txt awscli', 'uv pip install --python 3.13 -r r.txt', 'pip install --group dev', 'pip install -rr.txt', 'pip install --requirement=r.txt', 'uv pip install --extra api -r pyproject.toml'];
    await sweep(python, (run) => {
      expect(short('FROM base', `RUN ${run}`, 'COPY . .', 'RUN uv sync')).toEqual([]);
    });
    await sweep(['npm install --omit dev', 'npm install --workspace apps/api', 'npm install .', 'npm ci --include dev', 'npm ci --only production', 'npm ci --audit false'], (run) => {
      expect(short('FROM base', `RUN ${run}`, 'COPY . .', 'RUN npm ci')).toEqual([]);
    });
  });
});

describe('dockerLayerFindings: source', () => {
  it('takes the context, a folder and a wide glob for source', async () => {
    await sweep(SOURCES, (path) => {
      expect(short('FROM base', `COPY ${path} ./`, 'RUN npm ci')).toEqual(['layer-order 3<2']);
    });
  });

  it('takes a glob that matches a folder or a code file for source', async () => {
    await sweep(GLOB_SOURCES, (path) => {
      expect(short('FROM base', `COPY ${path} ./`, 'RUN npm ci')).toEqual(['layer-order 3<2']);
    });
  });

  it('takes a manifest, a named file, vendor and a stage copy for no source', async () => {
    await sweep(OTHER_COPIES, (path) => {
      expect(short('FROM base', `COPY ${path} ./`, 'RUN npm ci')).toEqual([]);
    });
  });

  it('judges a glob by what it matches in the context', () => {
    const glob = 'FROM base\nCOPY package* ./\nRUN npm ci';
    expect(findings(glob, ['package.json', 'package-lock.json'])).toEqual([]);
    expect(findings(glob, ['package.json', 'packages/db/index.mts']).map((f) => f.causeLine)).toEqual([2]);
    expect(findings('FROM base\nCOPY requirements* ./\nRUN pip install -r requirements.txt', ['requirements.txt', 'requirements-dev.txt'])).toEqual([]);
  });

  it('reads a path under the app folder as the path that the build arg gives', () => {
    const files = [...FILES, 'apps/api/.nvmrc', 'apps/api/Makefile', 'apps/shared/x.mts'];
    const causes = (source: string) => dockerLayerFindings(`FROM base\nCOPY ${source} ./\nRUN npm ci`, { matches: matcher(files), appPath: './apps/api/' }).map((f) => f.message.replace(/^.*the COPY of (\S+) .*$/, '$1'));
    for (const source of ['$LW_APP_PATH/.nvmrc', '${LW_APP_PATH}/Makefile', '$LW_APP_PATH/src/main.mts', '$LW_APP_PATH/package.json', '$LW_APP_PATH/none']) expect(causes(source), source).toEqual([]);
    for (const source of ['$LW_APP_PATH', '$LW_APP_PATH/src', '$LW_APP_PATH/src/*.mts', '$LW_APP_PATH/../shared', '$OTHER/src']) expect(causes(source), source).toEqual([source]);
  });

  it('takes an inline file for no source', () => {
    expect(short('FROM base', 'COPY <<EOF /etc/app.conf', 'COPY . .', 'EOF', 'RUN npm ci')).toEqual([]);
  });

  it('takes ADD of a folder for source, and ADD of a URL for none', () => {
    expect(short('FROM base', 'ADD ["src", "./src"]', 'RUN npm ci')).toEqual(['layer-order 3<2']);
    expect(short('FROM base', 'ADD https://example.com/src /src', 'RUN npm ci')).toEqual([]);
  });
});

describe('dockerLayerFindings: stages', () => {
  it('continues the stage that a stage starts from, whatever the case of its name', () => {
    expect(short('FROM node AS Base', 'COPY . .', 'FROM --platform=linux/amd64 base AS app', 'RUN npm ci')).toEqual(['layer-order 4<2']);
    expect(short('FROM node AS deps', 'RUN npm ci', 'FROM deps', 'COPY . .', 'RUN npm ci')).toEqual([]);
  });

  it('starts an unrelated stage and a sibling stage fresh', () => {
    expect(short('FROM node AS a', 'COPY . .', 'FROM node AS b', 'RUN npm ci')).toEqual([]);
    expect(short('FROM node AS base', 'FROM base AS a', 'COPY . .', 'FROM base', 'RUN npm ci')).toEqual([]);
  });
});

describe('dockerLayerFindings: stamp', () => {
  it.each(['LW_VERSION', 'LW_RELEASE=dev', 'LW_COMMIT', 'PORT=1 LW_BUILT_AT=""'])('finds an install after ARG %s', (arg) => {
    expect(short('FROM base', `ARG ${arg}`, 'RUN npm ci')).toEqual(['stamp-order 3<2']);
  });

  it('finds each install after the ARG, also a later one of the same package manager', () => {
    expect(short('FROM base', 'COPY uv.lock ./', 'RUN uv sync', 'COPY . .', 'ARG LW_COMMIT', 'RUN uv sync', 'RUN pip install .')).toEqual(['stamp-order 6<5', 'stamp-order 7<5']);
    expect(short('FROM base', 'RUN npm ci', 'ARG LW_COMMIT', 'RUN npm install -g pnpm', 'RUN pip install uv')).toEqual([]);
  });

  it('inherits the ARG of a parent stage, and no ARG of another stage or before the first FROM', () => {
    expect(short('FROM node AS base', 'ARG LW_COMMIT', 'FROM base', 'RUN npm ci')).toEqual(['stamp-order 4<2']);
    expect(short('ARG LW_COMMIT', 'FROM node', 'RUN npm ci')).toEqual([]);
    expect(short('FROM node AS a', 'ARG LW_COMMIT', 'FROM node', 'RUN npm ci')).toEqual([]);
  });

  it('accepts another ARG and a stamp after the install', () => {
    expect(short('FROM base', 'ARG LW_APP_PATH', 'RUN npm ci', 'ARG LW_COMMIT')).toEqual([]);
  });

  it('gives both rules for one install', () => {
    expect(short('FROM base', 'ARG LW_COMMIT', 'COPY . .', 'RUN npm ci')).toEqual(['layer-order 4<3', 'stamp-order 4<2']);
  });
});

describe('dockerLayerFindings: message and allowance', () => {
  it('names both lines and the fix', () => {
    const [layer, stamp] = findings('FROM base\nARG LW_COMMIT\nCOPY apps/api ./\nRUN npm ci');
    expect(layer?.message).toBe(
      'npm ci on line 4 runs after the COPY of apps/api on line 3, so each source change installs the dependencies again: copy only the manifests, the lockfile, vendor/ and patches/ before the install, and the source after it',
    );
    expect(stamp?.message).toBe('npm ci on line 4 runs after ARG LW_COMMIT on line 2, so each release installs the dependencies again: move the LW_* build args below the install');
  });

  const allowed = (...lines: string[]) => findings(['FROM base', 'COPY . .', ...lines].join('\n')).map((f) => f.allowed);

  it('takes the reason above the install, on its line and inside its continuation', () => {
    expect(allowed('# lw-allow image.layer-order: the install reads the source', 'RUN npm ci')).toEqual(['the install reads the source']);
    expect(allowed('RUN npm ci # lw-allow image.layer-order: small')).toEqual(['small']);
    expect(allowed('RUN apt-get update \\', '  # lw-allow image.layer-order: small', '  && npm ci')).toEqual(['small']);
  });

  it('takes the line above only when it is a comment line', () => {
    expect(allowed('RUN npm ci # lw-allow image.layer-order: small', 'RUN pnpm install')).toEqual(['small', undefined]);
    expect(allowed('  # lw-allow image.layer-order: small', 'RUN npm ci')).toEqual(['small']);
  });

  it('keeps the finding with no reason, another rule or a comment further up', () => {
    expect(allowed('# lw-allow image.layer-order:', 'RUN npm ci')).toEqual([undefined]);
    expect(allowed('# lw-allow image.layer-order', 'RUN npm ci')).toEqual([undefined]);
    expect(allowed('# lw-allow image.stamp-order: small', 'RUN npm ci')).toEqual([undefined]);
    expect(allowed('# lw-allow image.layer-order: small', '', 'RUN npm ci')).toEqual([undefined]);
  });
});

describe('dockerLayerFindings: project files', () => {
  it('accepts an npm workspace with manifests first', () => {
    expect(
      short(
        'FROM node:22-slim',
        'COPY package.json package-lock.json ./',
        'COPY apps/api/package.json ./apps/api/',
        'COPY tools/repo/check-npm.mjs ./tools/repo/',
        'COPY vendor/kit ./vendor/kit',
        'RUN npm install -g "$(node -p "require(\'./package.json\').packageManager")"',
        'RUN npm ci --omit=dev --workspace @demo/api --include-workspace-root \\',
        '  && npm cache clean --force',
        'COPY apps/api/src ./apps/api/src',
        'ARG LW_VERSION',
      ),
    ).toEqual([]);
  });

  it('accepts a uv app that installs its project after the source', () => {
    expect(
      short(
        'FROM python:3.12-slim',
        'COPY --from=ghcr.io/astral-sh/uv:0.11.30 /uv /uvx /bin/',
        'COPY pyproject.toml uv.lock ./',
        'COPY apps/api/pyproject.toml ./apps/api/',
        'COPY vendor/kit ./vendor/kit',
        'RUN uv sync --no-dev --extra api --no-install-project',
        'COPY apps/api/src ./src',
        'RUN uv sync --no-dev --extra api',
      ),
    ).toEqual([]);
  });

  it('accepts a two-stage pnpm site', () => {
    const install = ['RUN corepack enable && corepack prepare pnpm@11.15.1 --activate', 'COPY vendor/kit ./vendor/kit', 'COPY apps/api/package.json apps/api/pnpm-lock.yaml apps/api/pnpm-workspace.yaml ./apps/api/'];
    expect(
      short(
        'FROM node:22-slim AS build',
        ...install,
        'RUN pnpm --dir apps/api install --frozen-lockfile',
        'COPY apps/api/src ./apps/api/src',
        'RUN pnpm --dir apps/api build',
        'FROM node:22-slim',
        ...install,
        'RUN pnpm --dir apps/api install --frozen-lockfile --prod && pnpm store prune',
        'COPY --from=build /app/apps/api/dist ./apps/api/dist',
      ),
    ).toEqual([]);
  });

  it('refuses a uv app and both stages of a node app that copy the context first', () => {
    expect(short('FROM python:3.12-slim', 'ARG LW_APP_PATH', 'COPY . .', 'WORKDIR /app/$LW_APP_PATH', 'RUN uv sync --frozen --no-dev --no-editable', 'ARG LW_VERSION')).toEqual(['layer-order 5<3']);
    expect(
      short(
        'FROM node:22-slim AS console',
        'COPY . .',
        'RUN npm ci --workspace apps/admin',
        'ARG LW_VERSION',
        'RUN npm run build --workspace apps/admin',
        'FROM node:22-slim',
        'COPY . .',
        'RUN npm ci --omit=dev --workspace "$LW_APP_PATH"',
        'COPY --from=console /app/apps/admin/dist apps/admin/dist',
      ),
    ).toEqual(['layer-order 3<2', 'layer-order 8<7']);
  });
});
