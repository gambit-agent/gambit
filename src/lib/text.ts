/** Removes characters that would move the cursor or change its style. Tabs become spaces, line breaks stay. */
export function stripControls(text: string): string {
  return text
    .replaceAll('\t', '  ')
    .replace(/\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)|\u001b\[[0-?]*[ -/]*[@-~]/g, '')
    .replace(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/g, '')
}

export function truncate(text: string, maxLength: number): string {
  if (text.length <= maxLength) {
    return text;
  }
  return `${text.slice(0, maxLength)}\n...\n[truncated ${text.length - maxLength} characters]`;
}
