// The only module that reads process.env (tests/config.test.js): everything else receives its settings as arguments.

export const DEFAULT_PORT = 7470;

/** The backend's settings from the environment cc gives a plugin child. */
export function readConfig() {
  const env = process.env;
  const port = Number(env.PORT);
  return {
    port: Number.isInteger(port) && port > 0 ? port : DEFAULT_PORT,
    ccUrl: env.CONDUCTOR_URL || null,
    dataDir: env.CONDUCTOR_PLUGIN_DATA_DIR || null,
    // Where render_view looks for a system Chromium.
    searchPath: env.PATH ?? '',
  };
}
