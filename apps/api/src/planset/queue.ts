import type { Job, PgBoss } from "pg-boss";
import type { Kysely } from "kysely";
import { z } from "zod/v4";

import type { Database } from "../db/types.js";
import { performPlansetProcess, type PlansetProcessMessage } from "./process.js";

export const PLANSET_PROCESS_QUEUE = "planset.process";

const messageSchema = z.object({
  workspaceId: z.uuidv7(),
  takeoffId: z.uuidv7(),
  fileId: z.uuidv7(),
  actorMemberId: z.uuidv7(),
});

export async function ensurePlansetProcessQueue(boss: PgBoss): Promise<void> {
  const existing = await boss.getQueue(PLANSET_PROCESS_QUEUE);
  if (!existing) {
    await boss.createQueue(PLANSET_PROCESS_QUEUE, {
      retryLimit: 0,
      expireInSeconds: 300,
    });
  }
}

export async function enqueuePlansetProcess(
  boss: PgBoss,
  message: PlansetProcessMessage,
): Promise<string> {
  await ensurePlansetProcessQueue(boss);
  const id = await boss.send(PLANSET_PROCESS_QUEUE, message, { retryLimit: 0 });
  if (!id) {
    throw new Error("The plan-set queue did not accept the job.");
  }
  return id;
}

export async function registerPlansetProcessWorker(
  boss: PgBoss,
  db: Kysely<Database>,
): Promise<void> {
  await ensurePlansetProcessQueue(boss);
  await boss.work(PLANSET_PROCESS_QUEUE, async (jobs: Job<PlansetProcessMessage>[]) => {
    for (const job of jobs) {
      const parsed = messageSchema.safeParse(job.data);
      if (!parsed.success) {
        throw new Error("Plan-set process job was invalid.");
      }
      await performPlansetProcess(db, parsed.data);
    }
  });
}
