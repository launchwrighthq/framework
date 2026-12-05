// A test may inline the messageOf body: the body check covers module source only.
export const failureText = (err: unknown): string => (err instanceof Error ? err.message : String(err));
