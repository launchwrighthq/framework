// A planted file with two findings: the Node server of Hono, and a Node module with no prefix.
import { serve as nodeServe } from '@hono/node-server';
import { hostname } from 'os';

export const serve = (): string => `${typeof nodeServe} on ${hostname()}`;
