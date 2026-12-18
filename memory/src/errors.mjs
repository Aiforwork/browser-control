export class MemoryError extends Error {
  constructor(code, message, hint) {
    super(message);
    this.name = 'MemoryError';
    this.code = code;
    this.hint = hint;
  }
}

export function fail(code, message, hint) {
  throw new MemoryError(code, message, hint);
}
