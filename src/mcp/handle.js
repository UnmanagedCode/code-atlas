// The MCP envelope (cc's plugin forwarding contract), ported from the code-artifact plugin's src/mcp.js handle().
import { Refusal, refusalBody } from '../refusals.js';

const FORMATS = ['text', 'json'];

/**
 * One envelope `{tool, arguments, caller, format}` → `{status, body}`. A well-formed call answers 200: `{structured}`
 * (json), `{text}` (text), or a refusal `{error, code, details?}`. A malformed envelope or unknown format is 400.
 */
export async function handle(tools, envelope) {
  if (!envelope || typeof envelope !== 'object' || typeof envelope.tool !== 'string') {
    return { status: 400, body: { error: 'malformed envelope: expected {tool, arguments, caller, format}' } };
  }
  const { tool, arguments: args = {}, caller = {}, format = 'text' } = envelope;
  if (!FORMATS.includes(format)) return { status: 400, body: { error: 'format must be "text" or "json"' } };
  if (!Object.hasOwn(tools, tool)) return { status: 200, body: refusalBody(new Refusal('TOOL_UNKNOWN', `unknown tool ${tool}`)) };
  if (!args || typeof args !== 'object' || Array.isArray(args)) return { status: 200, body: refusalBody(new Refusal('INVALID_ARGUMENT', 'arguments must be an object')) };
  try {
    const data = await tools[tool].run(args, caller ?? {});
    return { status: 200, body: format === 'json' ? { structured: data } : { text: tools[tool].text(data, args) } };
  } catch (e) {
    if (e instanceof Refusal) return { status: 200, body: refusalBody(e) };
    console.error(`code-atlas: ${tool} failed:`, e);
    return { status: 200, body: refusalBody(new Refusal('INTERNAL', 'internal error')) };
  }
}
