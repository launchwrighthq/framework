import { describe, expect, it } from 'vitest';
import { shipNpmFixtures, shipWheelFixtures } from '../../../src/services/ship-fixtures.mts';

describe('shipNpmFixtures', () => {
  it('adds contract to an existing launchwright.fixtures list', () => {
    const next = shipNpmFixtures('{"name":"x","launchwright":{"fixtures":["http"]}}', 'ts/package.json');
    expect(JSON.parse(next ?? '')).toEqual({ name: 'x', launchwright: { fixtures: ['http', 'contract'] } });
  });

  it('keeps a package that lists contract', () => {
    expect(shipNpmFixtures('{"launchwright":{"fixtures":["contract"]}}', 'ts/package.json')).toBeNull();
  });

  it('refuses a package.json that is not JSON', () => {
    expect(() => shipNpmFixtures('{', 'modules/mail/ts/package.json')).toThrow('modules/mail/ts/package.json is not valid JSON');
  });
});

describe('shipWheelFixtures', () => {
  it('appends the entry to an existing force-include table', () => {
    const toml = '[tool.hatch.build.targets.wheel.force-include]\n"../env.toml" = "launchwright/mail/env.toml"\n\n[tool.uv.sources]\n';
    expect(shipWheelFixtures(toml, 'mail')).toBe(
      '[tool.hatch.build.targets.wheel.force-include]\n"../env.toml" = "launchwright/mail/env.toml"\n"../fixtures/contract" = "launchwright/mail/fixtures/contract"\n\n[tool.uv.sources]\n',
    );
  });

  it('keeps a pyproject that ships fixtures/contract', () => {
    expect(shipWheelFixtures('"../fixtures/contract" = "launchwright/mail/fixtures/contract"\n', 'mail')).toBeNull();
  });

  it('adds the table at the end when the pyproject has no wheel table', () => {
    expect(shipWheelFixtures('[project]\nname = "x"\n', 'ai_media')).toBe(
      '[project]\nname = "x"\n\n[tool.hatch.build.targets.wheel.force-include]\n"../fixtures/contract" = "launchwright/ai_media/fixtures/contract"\n',
    );
  });
});
