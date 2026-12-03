// Recognises a sequence of key presses, such as the Konami code. Kept free of
// DOM types so it can be unit tested in Node.

export const KONAMI_CODE = [
  'ArrowUp',
  'ArrowUp',
  'ArrowDown',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'ArrowLeft',
  'ArrowRight',
  'b',
  'a',
] as const;

/** Returns a function to call with each key; it returns true when the sequence completes. */
export function createKeySequence(
  sequence: readonly string[],
): (key: string) => boolean {
  const recent: string[] = [];
  return (key) => {
    recent.push(key.length === 1 ? key.toLowerCase() : key);
    if (recent.length > sequence.length) recent.shift();
    const complete =
      recent.length === sequence.length &&
      recent.every((pressed, index) => pressed === sequence[index]);
    if (complete) recent.length = 0;
    return complete;
  };
}
