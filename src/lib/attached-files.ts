/** Files a message mentioned are sent as part of it. This tells the two apart again. */
export function splitAttachedFiles(content: string): { text: string; files: string[] } {
  const start = content.lastIndexOf('\n\nFile context from @ mentions:\n\n<file_context>\n')
  if (start === -1) return { text: content, files: [] }
  return { text: content.slice(0, start), files: [...content.slice(start).matchAll(/^<file path="([^"]+)">$/gm)].map(([, name]) => name!) }
}
