/**
 * What the server checks about itself before it takes traffic.
 *
 * It is where the one background job in this product starts: digest
 * windows close on a timer rather than on a request, so something has to be running
 * even while nobody is visiting.
 *
 * It is also where the settings are read once: a server missing a secret or an address
 * stops here with the setting's name, not on the first request that needs it.
 */

/**
 * Runs once per runtime the app is built for — and that is two: the
 * Node server, and the edge bundle the language middleware lives in. The digest sweep
 * needs Node, so the import happens inside the Node branch. A static import would be
 * evaluated in both and take every request down with "Native module not found: node:fs".
 *
 * NEXT_RUNTIME is read here rather than through config.ts on purpose: it is Next's
 * own marker for which bundle is executing, not a setting of ours, and config.ts is
 * exactly the module that reads the filesystem — importing it to ask which runtime we
 * are in would do the very thing this guard exists to prevent.
 */
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { runsAsDeployment, settingsProblems } = await import("@/lib/config");
  const problems = settingsProblems();
  if (problems.length > 0) {
    const said = `The server cannot start with these settings (see .env.example):\n  ${problems.join("\n  ")}`;
    // An error thrown here leaves the server up and answering 500 to everything; in a
    // running deployment the process ends instead, so whatever started it shows the failure.
    // Written straight to the error stream: the logger reads a setting of its own, and
    // that may be the one that is wrong.
    if (runsAsDeployment()) {
      process.stderr.write(`${said}\n`);
      process.exit(1);
    }
    throw new Error(said);
  }
  // Throwing here stops the server, which is the point: digest timings that cannot be
  // read mean notifications silently never leave, which no request
  // would ever reveal. Starting the pass is the second half — a stack that switched it
  // off (NOTIFICATION_SWEEP_SECONDS=0) starts nothing, and still had its settings read.
  const { startDigestSweep } = await import("@/lib/notifications/poller");
  startDigestSweep();
}
