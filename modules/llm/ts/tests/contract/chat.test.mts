// Every chat driver runs the chat contract: the fake in memory, the real drivers against the
// recorded HTTP files in fixtures/http/. No test calls a live service.
import { runContract } from '@launchwrighthq/kernel/testing';
import { AnthropicChatDriver } from '../../src/drivers/chat/anthropic.mts';
import { FakeChatDriver, GeminiChatDriver, OpenAiChatDriver, OpenAiCompatibleChatDriver } from '../../src/index.mts';
import { chatContract } from '../../src/testing/index.mts';
import { profile } from '../support/recorded.mts';

runContract(chatContract, () => new FakeChatDriver());
runContract(chatContract, () => new AnthropicChatDriver(profile('anthropic', 'anthropic')));
runContract(chatContract, () => new OpenAiChatDriver(profile('openai', 'openai')));
runContract(chatContract, () => new OpenAiChatDriver(profile('openai', 'openai-responses', { providerOptions: { openai: { api: 'responses' } } })));
runContract(chatContract, () => new OpenAiCompatibleChatDriver(profile('deepseek', 'openai', { baseUrl: 'https://api.deepseek.com', bindsSchema: false })));
runContract(chatContract, () => new GeminiChatDriver(profile('gemini', 'gemini')));
