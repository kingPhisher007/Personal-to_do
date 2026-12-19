# ClipMate v3.0 (19 Dec 2026), built on v2.4.1

## New
- One clean look, light and dark. Auto (light 06:00 to 19:00), Always light or Always dark from the moon/sun button.
- Missed screen: every missed task, habit day and budget overspend stays until you decide.
  Tasks: Done, Today, Pick day, or Drop with a reason. Habits: Did it, or Skip with a reason. Budgets: note why.
  A bar above every screen and a count on the dock. "Decided lately" lists the last two weeks of reasons.
- Slack notifications (bell button): morning summary, evening check, over budget, share link opened, Send a test.
  Needs SLACK_WEBHOOK_URL on Render (steps in README, "v3.0: Slack").

## Changed
- Wood, Paper, iOS Glass, iOS Light and the graffiti wall are gone (about 1.4 MB lighter). Old style choices are cleared on first load.
- Styles moved to public/css/ as layered files: tokens, base, views, layout, features. Eight old stylesheets removed.
- theme.js now only handles light, dark and auto.
- Dropped tasks leave the plan but are kept in the database; reports show "N missed (M dropped with a reason)".
- Goal re-planning and "Fit into free time" skip dropped tasks. Marking a dropped task done or moving it brings it back.
- Name shown in the app, tab, installed app and share pages is now ClipMate.

## Data
- Added automatically: plan_tasks.dropped_at, plan_tasks.miss_note, table miss_acks. Nothing deleted.
- Backup format 9. Backups from every earlier version still restore.
