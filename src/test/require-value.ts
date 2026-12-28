export function requireValue<T>(value: T | undefined): T {
  if (value === undefined) throw new Error('Expected a test fixture value.');
  return value;
}
