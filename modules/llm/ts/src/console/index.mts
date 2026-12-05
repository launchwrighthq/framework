// @launchwrighthq/llm/console: the console endpoints of the `llm` module (pages Calls, Prices and Prompts).
import type { ConsoleExtension } from '@launchwrighthq/console';
import { definePermissions } from '@launchwrighthq/rbac';
import { listCalls } from './http/calls.mts';
import { listPrices, setPrice } from './http/prices.mts';
import { listPrompts, listPromptVersions, putPromptVersion } from './http/prompts.mts';

export { type CallPageView, callPageSchema, callSchema, callTotalsSchema, type CallView } from './http/calls.mts';
export { priceSchema, type PriceView, priceWriteResultSchema, type PriceWriteResultView } from './http/prices.mts';
export {
  promptFileSchema,
  type PromptFileRowView,
  promptFolderSchema,
  type PromptFolderView,
  promptVersionSchema,
  promptVersionsSchema,
  type PromptVersionsView,
  promptWriteResultSchema,
  type PromptWriteResultView,
} from './http/prompts.mts';

/** `llm.calls.read`: read the usage ledger in the console. */
export const llmCallsPermissions = definePermissions('llm.calls', ['read']);
/** `llm.prices.read`, `llm.prices.write`: read and add rates of the price table. */
export const llmPricesPermissions = definePermissions('llm.prices', ['read', 'write']);
/** `llm.prompts.read`, `llm.prompts.write`: read the prompt folder and add override versions. */
export const llmPromptsPermissions = definePermissions('llm.prompts', ['read', 'write']);

/**
 * `GET /v1/console/llm/calls`, `GET` and `POST /llm/prices`, `GET /llm/prompts`, `GET` and
 * `POST /llm/prompts/versions`. Pass it to `consoleRoutes(app, { extensions: [llmConsole] })`.
 */
export const llmConsole: ConsoleExtension = {
  module: 'llm',
  permissions: [llmCallsPermissions, llmPricesPermissions, llmPromptsPermissions],
  endpoints(a) {
    a.get('/llm/calls', listCalls, { id: 'console.llm.calls.list' });
    a.get('/llm/prices', listPrices, { id: 'console.llm.prices.list' });
    a.post('/llm/prices', setPrice, { id: 'console.llm.prices.set' });
    a.get('/llm/prompts', listPrompts, { id: 'console.llm.prompts.list' });
    a.get('/llm/prompts/versions', listPromptVersions, { id: 'console.llm.prompts.versions' });
    a.post('/llm/prompts/versions', putPromptVersion, { id: 'console.llm.prompts.put' });
  },
};
