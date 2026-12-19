# ClipMate

A personal cloud clipboard and to-do list. Paste text, links, code or files on one device and they appear on your other devices straight away.

One Node service serves both the app and the API, so you only deploy one thing to Render.

## Features

- **One look, light and dark.** (v3.0) A single clean theme replaces Wood, Paper, iOS Glass, iOS Light and the graffiti wall. The moon/sun button in the top bar picks Auto (light 06:00 to 19:00), Always light or Always dark.
- **Missed.** (v3.0) Anything that was due and did not get done waits on the Missed screen until you decide: planner and goal tasks (Done, Today, Pick a day, or Drop with a reason), habit days (Did it, or Skip with a reason) and budgets or categories that went over (note why). A bar above every screen and a count on the dock show how many wait. Decided lately keeps the last two weeks of reasons. Dropped tasks leave the plan but are never deleted, and reports count them.
- **Slack notifications.** (v3.0) A morning summary, an evening check of what is still open, an alert when a budget goes over, and (optional) when a share link is opened. Set them from the bell button. See "v3.0: Slack" below.

- **Upload a file.** (v2.4) The upload button in the top bar (also on Goals, Habits, Budget, Logbook and Notes, and in Ctrl K) reads a Markdown or text file and turns it into goals, budgets, tasks, habits, a week plan, logbook days, notes or checklists. You see a preview first, and nothing is saved until you confirm. See "v2.4: upload a file" below. Notes also have a **Read** button that shows them formatted.
- **Notes.** (v1.9) A Notes tab for as many notes as you like, separate from the logbook: title and body, saved as you type, search, and delete with Undo. If two devices change the same note you are asked what to keep. Guests cannot see notes. Notes are in backups (format 8).
- **Guest access.** (v1.8) The people icon in the top bar sets a password for a second login, username `guest`, for machines you do not trust. A guest sees only entries you switched on with the eye button, can edit their text, tick boxes and download their files, and nothing else. Every guest change is recorded: the entry is marked *Edited by guest*, and its history shows what changed and has a **Revert** button. Changing the password or switching guest access off signs the guest out. Guest sessions end after 12 hours or when the browser closes. Trashing an entry stops sharing it. History and sharing choices are in backups (format 7); the guest password is not, so set it again after moving to a new database.
- **Live sync.** Every open tab and device updates instantly (Server-Sent Events). No refresh.
- **Auto-delete.** Choose Keep, 5 min, 1 hour or 1 day when you save, or change it later from the clock button. A "fuse" bar on each entry burns down until it deletes itself.
- **Share links.** Share an entry, or a single file, as a public link that expires (5 min, 1 hour, 1 day or 7 days). No login needed to open it. You can revoke a link at any time.
- **Install as an app.** On Android, install it from Chrome, then use the system Share button in any app to send text, links, photos and files into Clipboard.
- **Smart entries.** Links show as link cards, code and shell commands get a monospace block with a Copy button, images get thumbnails and a preview, other files get download chips, and tasks get checkboxes.
- **Command bar.** Press Ctrl K (Cmd K on Mac) to search, copy an entry, switch views, change the default auto-delete or save what you typed. Ctrl Enter saves the text as a note.
- **Paste anywhere.** Ctrl V on the page saves text instantly. Pasted screenshots and dropped files upload as new entries, or attach to the entry you drop them on.
- **Pins.** Pin an entry to keep it on a shelf at the top. Pinning switches its auto-delete timer off, so a pinned entry is never removed by accident.
- **Trash.** Deleting an entry moves it to the Trash (with an Undo button). It can be restored for 30 days (`TRASH_DAYS`), then it is removed for good. Entries on an auto-delete timer skip the trash and are removed when the timer runs out.
- **Backup and restore.** The database icon in the top bar downloads everything (entries, files, pins, trash, share links, goals, plan, logbook) as one file, and restores it into any database, including a brand new one. Restoring twice does not duplicate anything, and a damaged or cut-off file is rejected without changing anything. A dot appears on the icon once the database is about 23 days old and has no recent backup.
- **Side panel.** On a wide screen a left panel holds a month calendar (dots show planned and written days), today's tasks with a quick add box, and your goals with progress. On a phone it opens from the menu button.
- **Plan.** Three views. *Day*: tick tasks, add new ones, see what is behind and move it. *Week* (Monday to Sunday): seven day cards, weekday and weekend progress bars, a focus line, "By Sunday I can...", a learning log of task notes, a weekly review, and the last eight weeks. *Goals*: a goal such as "Learn DevOps" has a length in days and topics, each lasting some number of study days. The plan lays them onto weekdays (or weekends too) and shows if they do not fit.
- **Moving work.** Any unfinished task can go to today, tomorrow, the weekend, next week or any day, one at a time, all of a day at once, or by dragging it onto another day. Re-lay a goal from today to slide the rest later. Tasks show how many times they were moved.
- **Parts of a goal: place, bundle, group, drag.** In a goal, the date beside each part is a button: tap it to put the part on any day, or on a weekend. *Select parts* lets you tick several and make them one day's work, a weekend (Saturday fills to a full day, the rest goes to Sunday), or a named *group*. Groups fold up, show their own progress and date range, and can be moved as a whole from their ... menu. Drag a part by its dots to reorder it, drop it on a group to put it inside, or drop it on a day or weekend in the tray that appears at the bottom (the month calendar on the left works too). Works with a mouse and with a finger: on a phone use the dots, or press and hold a row. Parts you place stay put when you press "Reschedule the rest", and the parts you did not place flow around them. Esc cancels a drag.
- **Logbook.** (called the diary in earlier versions) One entry per day for the whole year, saved as you type. Mood, tags, optional prompts (work, life, wins, struggles, tomorrow), a year grid coloured by mood, month list, search, "on this day" from earlier years, and a warning if another device changed the same day.
- **Budget.** (v1.5) A budget for a week, a month or a year, in Ghana cedis (GH₵). Enter the money you have and the savings you want to set aside; what you can spend is the money minus savings. Log spending with an amount, category, note and date: it comes off what is left, and the bar and the big "Left to spend" figure change colour as it runs down (green, then amber from 70%, red from 90% or when over). Categories (Food, Transport, Entertainment, Others to start, plus your own) each have a limit and their own bar, and you are warned when one goes over or when limits add up to more than you can spend. Edit or delete any spending record, category or budget. **Roll leftover into next week/month/year** starts the next budget with the leftover carried in as extra money (an overspend is carried as a deduction) and copies your categories and limits. A budget card also sits in the side panel, and Ctrl K has "Budget: add spending". Budgets and spending are in backups (backup format 4; older backups still restore).
- Phone layout, search across text and file names.

## Run locally

```bash
podman run -d --name clip-pg -e POSTGRES_PASSWORD=dev -e POSTGRES_DB=clipboard -p 5433:5432 docker.io/library/postgres:16

npm install
export DATABASE_URL=postgres://postgres:dev@127.0.0.1:5433/clipboard
export APP_USER=me APP_PASSWORD=devpass SESSION_SECRET=$(openssl rand -hex 32)
node --watch server.js
```

Open http://localhost:3000. The database tables are created and upgraded automatically on start.

## Deploy on Render

1. Push this folder to GitHub.
2. In Render choose **New, then Blueprint**, and select the repo. It reads `render.yaml` and creates the web service and a Postgres database.
3. When asked, enter `APP_USER` and `APP_PASSWORD`. Use a long, unique password: the app is on the public internet.
4. Open the `.onrender.com` address and log in.

To update later, push to GitHub and Render redeploys. Existing data is kept.

## Install on your phone

Open your Render address in Chrome on Android, log in, then use the browser menu and choose **Install app** (or use the install button in the top bar). After that, Clipboard appears in the Android share sheet.

iPhone: Safari can add the page to the home screen, but iOS does not support share-to-web-app, so the share sheet feature is Android only.

Installing needs HTTPS, which Render provides.

## Settings

| Variable | Purpose |
| --- | --- |
| `DATABASE_URL` | Postgres connection string |
| `APP_USER`, `APP_PASSWORD` | Your login |
| `SESSION_SECRET` | Long random string that signs your login cookie |
| `MAX_FILE_MB` | Largest upload, default 10 |
| `TRASH_DAYS` | Days deleted entries stay in the trash, default 30 |
| `SLACK_WEBHOOK_URL` | (v3.0, optional) Slack incoming webhook link for notifications. Kept only here, never in the database or backups |
| `APP_TZ` | (v3.0, optional) Time zone for the Slack morning and evening messages, default `Africa/Accra` |
| `APP_URL` | (v3.0, optional) Link put in Slack messages. Render's own address is used if this is not set |

## When the free database expires

1. Open the app, click the database icon, then **Download backup**.
2. On Render, create a new Postgres database and put its connection string in `DATABASE_URL`. Redeploy so the tables are created.
3. Log in, click the database icon, choose the backup file and click **Restore**.

Files live in the backup too, so it can be large. Share links keep working as long as the app address stays the same.

## Notes

- Files live in the database, so large files use up database space quickly. Auto-delete helps.
- Free Render web services sleep when idle, so the first load can take about 30 seconds. Live sync reconnects by itself.
- Free Render Postgres has been time-limited (30 days, as far as I know). Check current terms, or point `DATABASE_URL` at a free Neon or Supabase Postgres.
- Share links are unguessable (144-bit random) and send `noindex`, but anyone who has the link can open it until it expires. Revoke it from the share dialog if you sent it by mistake.
- Fonts (Geist) are bundled in `public/fonts`, so nothing loads from third-party sites.


## v1.3: hours, habits, weekends, easier to learn

- **Plan by time.** Every task can have a time ("Gym 1h", "Read 30m", "half day"). Each day shows its load against a full day (8h by default, changeable). Goal parts take hours or days ("3h", "90m", "2 days").
- **Moving joins what is there.** A day can hold many things; goal parts fill a day up to its time per day and the next part joins the same day if it fits.
- **Habits tab.** Repeat things every day, weekdays, weekends or chosen days, with streaks and a 14-day strip. Created from the Add dialog ("More...") or the Habits tab.
- **Weekend tab.** Saturday and Sunday together, one tap to carry what is left to next weekend, drag onto other weekends. Goals can use "Weekends only".
- **Missed box.** Lists unfinished one-off and goal tasks; "Fit into free time" gives each the nearest day with room.
- **Easier to learn.** Visible Add / More buttons, hints on each tab, a "?" help dialog, starter examples, plainer words.
- Side panel no longer overflows with long titles.
- Upgrades existing data automatically (old topic days become full days; "weekends too" becomes every day). Backup format 3 still restores older backups.
- Feedback on tasks: leave a hidden note via the ... menu; it shows only as a small "feedback" chip until clicked (v1.3.1).


## v1.5: budget

- New Budget section (side panel and Ctrl K). New tables `budgets`, `budget_cats`, `budget_spend` are created automatically on start; nothing existing changes.
- Server code is in `budget.js`, the page in `public/budget.js`. Deleting a category keeps its spending (shown as "No category"). Spending must be dated inside the budget's period.
- Backups include budgets (format 4). A backup made by v1.5 cannot be restored into an older version of the app.

## v1.6: weeks drawn from a month, and money in

- **Draw from a bigger budget.** On a month budget, "Draw a week from this month" (on a year: "Draw a month") takes an amount out of it for the smaller budget. The bigger budget's "Left to spend" drops by what it gave out, and if the smaller one is overspent the extra comes out of the bigger one too. The smaller budget shows what its parent has left, a link back to it, and the parent lists everything drawn from it. The suggested amount is a fair share of what is left. Rolling a week over keeps it under the same month while the new week starts inside it.
- **Money in.** Each budget has a Money in card for salary, gifts or anything that arrives during the period (amount, where from, date). It adds to what you can spend, rolls over with the leftover, and can be edited or deleted. Ctrl K has "Budget: add money in".
- Backups are format 5 and include which budget was drawn from which, and money in. New column and table are added automatically on start. Deleting a bigger budget leaves the smaller ones standing on their own.

## v1.6.1: budgets start on the day you make them

- A budget no longer snaps to Monday or the 1st. It starts on the day you pick (today by default) and runs a full period from it: a week made on Wednesday 25 Nov runs to Tuesday 1 Dec, a month from 29 Nov runs to 28 Dec, a year to the day before the same date next year. Rolling over starts the next one the day after. A month that starts on the 29th to 31st ends the day before the shortest matching date (31 Jan runs to 27 Feb). Budgets named automatically use their dates, like "29 Nov to 28 Dec 2026".
- Budgets made earlier keep the dates they already have. The planner's weeks still start on Monday.

## v1.6.2: change the start day of a budget

- Edit budget now has a **Start day**. Changing it moves the whole period (a week, month or year from that day). It is refused if spending or money-in records would fall outside the new dates, or if a smaller budget drawn from it would start outside them. Use this to fix budgets made before v1.6.1, which started on the 1st or on Monday.

## v1.7: reports

- New **Report** tab: Week, Month or Year, with previous/next and "This week/month/year". Weeks start on Monday like the planner; months and years are calendar ones.
- Each report covers tasks (done, missed, by goal, per day), habits and streaks, money (spent, money in, per day, where it went, biggest spends), logbook (entries, average mood, tags) and the weekly review, plus a comparison with the period before and a few plain sentences at the top.
- **Finished periods are saved automatically** (last 26 weeks, 12 months, 5 years). **Save a copy** keeps the current one as it is now. Saved copies show the period as it was when saved.
- **Print / PDF** prints just the report; choose "Save as PDF" in the print window.
- Backups are now format 6 (they include saved reports); an older app cannot restore them.
- The Start day check from v1.6.2 is unchanged.

## v1.7.1: a task can be moved only 5 times

- Once a task has been moved 5 times it stays on its day. The Move options and drag-and-drop are no longer offered for it, and its chip reads "moved 5×, stays here". Before that the chip counts up, "moved 2× of 5".
- It holds everywhere: the task menu, drag and drop, "Fit into free time", bulk moves such as "Carry to next week" (those tasks are skipped and the message says how many stayed), placing goal parts, and automatic rescheduling of a goal.
- You can still rename it, change its time, add feedback, tick it done or delete it. Moves already made on existing tasks count.

## v2.4: upload a file

Start each thing with a heading. One file can hold several.

| Heading | What you write under it |
| --- | --- |
| `# Goal: name` | `start:`, `per day: 2h`, `days: weekdays`; `##` headings become groups; `- part (3h)` or `(2d)` |
| `# Budget: name` | `period:`, `start:`, `total:`, `savings:`; `## Categories` (`- Food: 600`), `## Spending`, `## Money in` (lists or tables) |
| `# Tasks` | `## Today`, `## Saturday`, `## 2026-12-09`; `- [ ] task 30m` |
| `# Habits` | `- Read (weekdays, 30m)` |
| `# Week of 2026-12-07` | `Focus:`, `By Sunday I can:`, `Review:`, `Rating:`, and day headings with tasks |
| `# Logbook` | `## date`, `mood: 4`, `tags:`, text, `### Work`, `### Wins` ... |
| `# Note: title` | anything; kept as written |
| `# Checklist: title` | `- [ ] item` |

- A file without these headings still works: pick **Read it as** in the dialog, or let the app guess. Check the preview.
- The dialog has downloadable templates and a **Copy AI prompt** button for turning messy notes into this layout.
- Existing data is never replaced. Logbook days and week notes are added to; identical tasks, habits, notes, clipboard entries and spending are not added twice. A goal or budget can be added to one you already have. (Uploading the same goal or budget as *new* does make a second copy; the preview warns for goals.)
- Only `.md` and `.txt` style text files. Word, PDF and spreadsheets are not read.
- No new tables; backups are unchanged (format 8).

## v3.0: one look, Missed, Slack

- **Theme.** One modern look in light and dark. The styles now live in `public/css/` as five files in CSS layers (tokens, base, views, layout, features), so a later layer always wins and no rule needs `!important` tricks to beat another. The four graffiti pictures (about 1.4 MB) are gone, and old style choices saved on a device are cleared on first load.
- **Missed screen.** See Features. Habit days count from the day v3.0 first runs (so old unticked days do not flood the list) and only for the last 14 days. The 5-move limit still applies: a task moved 5 times can only be done or dropped.
- **Backups.** Format 9 adds dropped tasks with their reasons and budget notes. Backups from every earlier version still restore.
- **Database.** Two new columns on `plan_tasks` (`dropped_at`, `miss_note`) and one new table (`miss_acks`) are added automatically at start. Nothing is deleted.

### Slack

1. In Slack, go to api.slack.com/apps, choose **Create New App**, then **From scratch**, name it ClipMate and pick your workspace.
2. Open **Incoming Webhooks**, switch it on, choose **Add New Webhook to Workspace**, and pick the channel (a private channel or a DM to yourself works).
3. Copy the webhook link. It starts with `https://hooks.slack.com/services/`. Treat it like a password: anyone with it can post to that channel.
4. On Render, open the ClipMate web service, go to **Environment**, add `SLACK_WEBHOOK_URL` with that link, and save. Render restarts the app.
5. In ClipMate, press the bell button, choose which messages you want and the times, and press **Send a test**.

Render's free plan puts the app to sleep after about 15 minutes with no visits. A timed message is sent the next time the app is awake during that part of the day, so the morning summary can come late, or not at all on a day you never open the app. A free uptime pinger that opens `/healthz` every 10 minutes keeps it awake.
