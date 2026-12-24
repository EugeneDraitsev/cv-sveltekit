/** Shader source without comments, indentation and blank lines. */
export function squeezeShader(code: string) {
  return squeezeLines(code.replace(/\/\/.*$/gm, ''));
}

/**
 * The same for TypeScript with shader code in template literals, where only a
 * comment that has the line to itself is safe to drop.
 */
export function squeezeTemplates(code: string) {
  return squeezeLines(code.replace(/^[ \t]*\/\/.*$/gm, ''));
}

const squeezeLines = (code: string) =>
  code
    .replace(/^[ \t]+|[ \t]+$/gm, '')
    .replace(/\n{2,}/g, '\n')
    .trim();
