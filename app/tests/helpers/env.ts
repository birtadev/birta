/**
 * Env helpers shared by config-reading tests: each suite tracks its own key
 * set, so a factory keeps save/restore scoped to exactly those vars.
 */
export function makeEnvHelpers(keys: readonly string[]): {
  applyEnv: (overrides: Record<string, string | undefined>) => Map<string, string | undefined>;
  restoreEnv: (saved: Map<string, string | undefined>) => void;
} {
  /** Snapshots the tracked vars, then applies the overrides on top. */
  function applyEnv(
    overrides: Record<string, string | undefined>,
  ): Map<string, string | undefined> {
    const saved = new Map(keys.map((k) => [k, process.env[k]]));
    for (const [k, v] of Object.entries(overrides)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    return saved;
  }

  /** Puts every snapshotted var back, deleting the ones that were unset. */
  function restoreEnv(saved: Map<string, string | undefined>): void {
    for (const [k, v] of saved) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }

  return { applyEnv, restoreEnv };
}
