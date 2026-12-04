import { describe, expect, it } from 'vitest';
import { THEME_TOKENS, themeVariables } from './mermaidTheme';

describe('Mermaid theme', () => {
  it('takes every colour variable from the token resolver', () => {
    const v = themeVariables((t) => `resolved(${t})`, true);
    for (const [k, token] of Object.entries(THEME_TOKENS)) expect((v as Record<string, unknown>)[k]).toBe(`resolved(${token})`);
    expect(v.darkMode).toBe(true);
  });
});
