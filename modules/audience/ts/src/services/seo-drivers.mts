// The search console drivers by engine name. A project adds an engine with `extend(name, factory)`
// on token `SEARCH_CONSOLES`, and names it in `audience.searchConsole.sites[].engines`.
import { CLOCK, type DriverFactory, Manager } from '@launchwrighthq/kernel';
import { BingSearchConsole } from '../drivers/search-console/bing.mts';
import type { SearchConsoleDriver } from '../drivers/search-console/contract.mts';
import { FakeSearchConsole } from '../drivers/search-console/fake.mts';
import { GoogleSearchConsole } from '../drivers/search-console/google.mts';
import { YandexSearchConsole } from '../drivers/search-console/yandex.mts';

export class SearchConsoleManager extends Manager<SearchConsoleDriver> {
  protected readonly kind = 'audience.searchConsole';
  protected readonly drivers: Record<string, DriverFactory<SearchConsoleDriver>> = {
    google: (cfg, c) => new GoogleSearchConsole(cfg, c.has(CLOCK) ? { clock: c.get(CLOCK) } : {}),
    bing: (cfg) => new BingSearchConsole(cfg),
    yandex: (cfg) => new YandexSearchConsole(cfg),
    fake: (cfg) => new FakeSearchConsole(cfg),
  };
}
