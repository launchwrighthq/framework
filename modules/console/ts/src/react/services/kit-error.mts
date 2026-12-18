// The error of a console rule in the browser, with a code and a context as `LaunchwrightError` has.
// The browser bundle of the console holds no kernel file, and the bundle guard test checks it.
export class ConsoleKitError extends Error {
  readonly code: string;
  readonly context: Record<string, unknown>;

  constructor(code: string, message: string, context: Record<string, unknown> = {}) {
    super(message);
    this.name = 'ConsoleKitError';
    this.code = code;
    this.context = context;
  }
}
