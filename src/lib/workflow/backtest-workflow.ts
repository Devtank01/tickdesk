import {
  finalizeRunStep,
  prepareRunStep,
  processChunkStep,
} from "./backtest-steps";

/**
 * Pure durable Vercel Workflow orchestrator (no direct Node.js module imports).
 * Passes only lightweight references (ownerId, runId, chunkIndex) between steps.
 */
export async function backtestWorkflow(
  ownerId: string,
  runId: string
): Promise<{ runId: string; status: string }> {
  "use workflow";
  console.log("[TickDesk workflow] started", { runId });
  const plan = await prepareRunStep(ownerId, runId);
  let totalTicks = 0;
  let totalRejected = 0;
  let totalDupes = 0;
  let anyPartialWarning = false;

  for (let i = 0; i < plan.chunkCount; i++) {
    const res = await processChunkStep(ownerId, runId, i, plan);
    if (res.cancelled) {
      return { runId, status: "cancelled" };
    }
    totalTicks += res.tickCount;
    totalRejected += res.rejected;
    totalDupes += res.dupes;
    if (res.partialWarning) anyPartialWarning = true;
  }

  await finalizeRunStep(ownerId, runId, plan, totalTicks, totalRejected, totalDupes, anyPartialWarning);
  return { runId, status: "completed" };
}
