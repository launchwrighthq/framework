// The chat contract helpers: the next assistant turn and the parts of a tool result.
import { describe, expect, it } from 'vitest';
import * as contract from '../../../../src/drivers/chat/contract.mts';
import { assistantMessage, type ChatResult, refuseToolImages, toolImages, toolText } from '../../../../src/drivers/chat/contract.mts';
import * as root from '../../../../src/index.mts';
import type { AssistantMessage, ThinkingBlock, ToolMessage } from '../../../../src/index.mts';

const BLOCK = { driver: 'anthropic', text: 'Plan.', signature: 'sig' };
const result: ChatResult = { text: 'Calling.', toolCalls: [{ id: 't1', name: 'f', arguments: { a: 1 } }], stopReason: 'tool_use', usage: {}, model: 'm', thinking: [BLOCK] };

describe('assistantMessage', () => {
  it('builds the next assistant turn from a result', () => {
    expect(assistantMessage(result)).toEqual({ role: 'assistant', content: 'Calling.', toolCalls: [{ id: 't1', name: 'f', arguments: { a: 1 } }], thinking: [BLOCK] });
  });

  it('leaves out empty tool calls and thinking blocks', () => {
    expect(assistantMessage({ ...result, toolCalls: [], thinking: [] })).toEqual({ role: 'assistant', content: 'Calling.' });
  });
});

describe('toolText', () => {
  it('joins the text parts of a tool result with a blank line', () => {
    const parts = [
      { type: 'text' as const, text: 'a' },
      { type: 'image' as const, mediaType: 'image/png', data: 'x' },
      { type: 'text' as const, text: 'b' },
    ];
    expect(toolText(parts)).toBe('a\n\nb');
    expect(toolText('plain')).toBe('plain');
    expect(toolImages(parts)).toEqual([{ type: 'image', mediaType: 'image/png', data: 'x' }]);
    expect(toolImages('plain')).toEqual([]);
  });
});

describe('refuseToolImages', () => {
  it('refuses a tool image for a driver without vision', () => {
    const messages = [{ role: 'tool' as const, toolCallId: 't1', name: 'f', result: [{ type: 'image' as const, mediaType: 'image/png', data: 'x' }] }];
    expect(() => refuseToolImages(messages, () => false, { driver: 'fake', profile: 'p' })).toThrow(expect.objectContaining({ kind: 'unsupported', context: expect.objectContaining({ driver: 'fake', profile: 'p' }) }));
    expect(() => refuseToolImages(messages, () => true, { driver: 'fake', profile: 'p' })).not.toThrow();
  });
});

describe('the package root', () => {
  it('gives the thinking and tool result names from the package root', () => {
    const names = ['assistantMessage', 'toolText', 'toolImages', 'splitToolImages', 'refuseToolImages'] as const;
    expect(names.map((n) => root[n])).toEqual(names.map((n) => contract[n]));
    const block: ThinkingBlock = BLOCK;
    const turn: AssistantMessage = { role: 'assistant', content: '', thinking: [block] };
    const tool: ToolMessage = { role: 'tool', toolCallId: 't1', name: 'f', result: 'ok', isError: true };
    expect([turn.role, tool.role]).toEqual(['assistant', 'tool']);
  });
});
