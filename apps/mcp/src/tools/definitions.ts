import * as createCompetitionResult from "./create/create_competition_result";
import * as createPracticeLog from "./create/create_practice_log";
import * as getEventProgress from "./read/get_event_progress";
import * as getMyBestTimes from "./read/get_my_best_times";
import * as getMyPractice from "./read/get_my_practice";
import * as listMyCompetitions from "./read/list_my_competitions";
import * as listMyGoals from "./read/list_my_goals";
import * as listMyPractices from "./read/list_my_practices";
import * as listMyRecords from "./read/list_my_records";
import type { z } from "zod";

import type { ToolContext, ToolResult } from "./common";

type ReadTool = {
  definition: { name: string; title: string; description: string; annotations: object; inputSchema: z.ZodRawShape };
  handler: (ctx: ToolContext, input: never) => Promise<ToolResult>;
};

const TOOLS = [
  listMyRecords,
  getMyBestTimes,
  getEventProgress,
  listMyPractices,
  getMyPractice,
  listMyGoals,
  listMyCompetitions,
  createPracticeLog,
  createCompetitionResult,
] as unknown as ReadTool[];

export const TOOL_DEFINITIONS = TOOLS.map((t) => t.definition);

export function findTool(name: string): ReadTool | undefined {
  return TOOLS.find((t) => t.definition.name === name);
}
