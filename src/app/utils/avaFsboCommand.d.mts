type FsboScope = { type: 'national' | 'state' | 'zip'; value: string };
export function normalizeFsboScope(scope: unknown): FsboScope | null;
export function parseFsboCommand(input: unknown): { scope: FsboScope | null; maxAsk?: number } | null;
