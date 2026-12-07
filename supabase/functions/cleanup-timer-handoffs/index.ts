import { createCleanupTimerHandoffsHandler } from "../_shared/cleanup-timer-handoffs-handler.ts";

Deno.serve(createCleanupTimerHandoffsHandler());
