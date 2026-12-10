---
name: swimhub
description: Use the SwimHub tools to look up, register, fix and delete the user's own swimming records (race results, best times, practices, goals and meets).
---

# SwimHub

SwimHub is a training and race-record app for competitive swimmers. The SwimHub tools work only on the signed-in user's own data.

## Reading
- Race records: `list_my_records` (filter by stroke, distance, pool length and dates). Best times: `get_my_best_times`. One event over time: `get_event_progress`.
- Practices: `list_my_practices`, then `get_my_practice` for the full menu. Goals: `list_my_goals`. Meets: `list_my_competitions`.
- Times are shown as `M:SS.ss` or `SS.ss` (for example `1:02.45` or `27.30`). Pool length is `25m` (short course) or `50m` (long course).

## Registering
- A day of practice: `create_practice_log`. A meet result: `create_competition_result`.
- Before saving, show the user what you read from their text, photo or results page (event, distance, times) and let them confirm. Reading mistakes are common.
- Send a new `request_id` for each new registration. Reuse it only when retrying the same request.

## Fixing and deleting
- Find the item first with a list tool, then use `update_my_record`, `update_my_competition`, `update_my_practice`, `update_my_practice_log`, `delete_my_record` or `delete_my_practice`.
- Change or delete one item at a time, and confirm with the user before deleting. A delete cannot be undone.

## Limits
- The free plan has the same limits as the SwimHub app (3 splits per record, 18 times per practice menu). When a tool returns `plan_limit`, explain the limit and suggest splitting or trimming. Do not promote or sell plans.
- Team data is not changed through these tools, and practices or meets linked to Google Calendar cannot be edited here. Point the user to the SwimHub app for those.
