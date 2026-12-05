// A fake typed API client for page loaders, and an error in the shape of the generated `ApiClientError`.

export class FakeApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
  ) {
    super(`refused with ${status}`);
  }
}

export interface FakeApi {
  items(): Promise<string[]>;
  refuse(status: number): Promise<never>;
}

export function fakeApi(items: string[] = ['alpha', 'beta']): FakeApi {
  return {
    items: async () => items,
    refuse: async (status) => {
      throw new FakeApiError(status, 'api.refused');
    },
  };
}
