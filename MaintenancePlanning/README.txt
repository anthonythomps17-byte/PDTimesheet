MAINTENANCE PLANNING MODULE

Plans maintenance from machine run hours (SCADA or meter readings) and calendar
intervals, within the rules on the Rules page and the Mech/Elec labour available.
Records completions and reports schedule adherence.


DEPLOY
1. In SSMS, run add_maintenance_planning.sql against ProcessDevelopment_QA
   (nothing highlighted). It is safe to run more than once. It creates the mnt
   schema, its tables and views, the planner settings and four example shift
   patterns. Run it on the server that also hosts SCADA_LIVE; if SCADA_LIVE
   isn't there the SCADA views are created empty - re-run the script later.
   Then run add_mnt_task_crew.sql the same way (crew size on tasks), and
   add_mnt_machine_hours_reset.sql (meters that show hours since service), and
   add_mnt_shift_report_hours.sql (hours from SCADA's SHIFT_REPORT), and
   add_mnt_multiday_oneoff.sql (tasks over several days, one-off jobs), and
   add_mnt_apprentices.sql (apprentices), add_mnt_rule_max_per_week.sql and
   add_mnt_issue_week_do_together.sql (weekly limits, issued weeks, do together),
   and add_mnt_reported_issues.sql (reported issues).
2. Deploy the API build as usual. New in appsettings (optional, defaults shown):
     "Maintenance": { "NightlyEnabled": true, "NightlyHour": 2 }
3. Copy the MaintenancePlanning folder over the existing site.

The nightly run happens inside the API once a day after NightlyHour. If IIS has
stopped the site overnight it runs soon after the first request of the day. To
make it run on time, set the IIS app pool's Start Mode to AlwaysRunning (and
Idle Time-out to 0). Setup > Settings also has "Run nightly steps now".


WHO CAN DO WHAT
Managers - users with the Admin, Manager or "Maintenance Manager" role - edit
setup, rules, labour and absences, run the planner, move/cancel/approve jobs and
sign off completions. To give the engineering manager this without Admin, add a
role named "Maintenance Manager" in security.Roles and assign it.
Everyone else signed in can view everything, enter meter readings and complete
jobs. They see absences only as "Unavailable" (no holiday/sickness detail).


FIRST-TIME SETUP (in this order)
1. Setup > Departments, Groups, Machine types.
2. Setup > Machines. Unmapped SCADA columns are listed at the top - click one
   to add it. A machine's SCADA column is its column in TOTAL_RUN_HOURS.
   "SCADA shift report" takes RUN_HRS_LAST_MAINT (hours since maintenance) from
   SCADA_LIVE.dbo.SHIFT_REPORT; its SCADA name is the MACHINE there (e.g. PC1,
   R2). It resets in SCADA at each service, so last done is always 0 hours.
   Machines not logged by SCADA take Manual meter readings. Tick "Meter shows
   hours since service" when the figure goes back to 0 at each service: then
   completing a service records a 0 h reading and the count starts again.
3. Setup > Task library: interval in run hours and/or days, the % of interval to
   start planning at (default 90), Mech/Elec hours (total person-hours), Mech/Elec
   people needed at once (0 = don't check), checklist.
4. Rules: allowed days per type/group, max machines down, blackouts, gaps.
   With no "Allowed days" rule a machine can be planned Mon-Fri (Settings).
5. Setup > Shift patterns and People (trade, pattern, % time for planned work).
6. Due list: set "Last done" for each machine x task - the counter starts there.
7. Due list or Plan board: Run planner.


JOBS OVER SEVERAL DAYS, ONE-OFF JOBS, THE WEEKLY PLAN
- A task can be "Done over" 2-5 days (Task library), each day named (e.g. Oven,
  Twister) with its own Mech/Elec hours and crew. Day 1 goes where the planner
  finds room; each later day on the next day the machine may come down (allowed
  day, no blackout), and every day must pass the rules and have its labour.
  The machine counts as down on every day; it's completed once. On the Plan
  board each day has a card - drag the first day; the rest follow.
- Plan board > Plan a job: put a machine's task on a chosen day by hand (e.g.
  SC1-SC4 before their last-done dates are known). The rules must allow the
  day; short labour asks first. Completing it sets the last-done date.
- Setup > Job list: repeat jobs (mostly contractor work) with contractor, days,
  machine and labour. Add one-off job > "From the job list" fills them in;
  "Add to the job list for next time" saves a new one.
- Plan board > Add one-off job: work that isn't in the task library
  ("Workshop Pump Repairs", "Environ - RTO Heat recovery system") as PM
  Maintenance or Planned Work, over one or more days, with an optional machine
  (counts as down) and Mech/Elec hours per day (counted against labour).
- Issue week (Plan board): freezes that Saturday-Friday week. The planner no
  longer books into it and an absence only proposes moves (Changes, for
  approval); managers can still move jobs by hand. "Reopen week" undoes it.
- Weekly plan (Sat-Fri): the Engineering Dept. sheet - Saturday to Friday, week
  number of the Monday, issued by whoever issued the week (or "DRAFT" and the
  person downloading it when it hasn't been issued). PM rows list each day's
  jobs ("H23", "PC5 Oven Maintenance") then one-off PM jobs; Planned Work rows
  the Planned Work jobs. Logos: put ngf-logo.png and nsg-logo.png in a Branding
  folder in the API folder (otherwise they're drawn as text).


REPORTED ISSUES (Due list)
- Found a problem that can wait for the next service? Due list > Report an
  issue (or "Report issue" on a machine's row, or on a job on the Plan board):
  what's wrong, days needed, trade (Mech/Elec) and people. Anyone signed in
  can report one; managers, or whoever reported it, can edit or remove it.
- It goes with the machine's next open planned job and adds its labour: each
  person a full 8 h shift on each of its days, from the job's first day. A
  2-day issue on a 1-day job makes the job 2 days (the machine is down both;
  the extra day goes on the next day the machine may come down). It moves with
  the job. With no job planned yet, it waits and the planner books it with the
  machine's next one (and allows for its days and labour).
- Complete: tick the issues fixed on the job. Any left go on to the
  machine's next job. The Plan board shows "+1 issue" on the job; the plan PDF
  lists them; the weekly sheet says "H23 + 1 issue".
- SCADA_LIVE has no maintenance notes to use: its Notes columns (alarm tables)
  are always empty, so issues are kept in mnt.ReportedIssues.


HOW THE PLANNER DECIDES
- Due date: hours tasks use the run rate (average hours/day over the last 28
  days); calendar tasks last done + interval; "either" tasks the earlier.
- A task is planned once it reaches its threshold % (hours) or is due within 14
  days (calendar), on the first day up to its due date that passes the rules and
  has the Mech/Elec hours free. If there's none it goes on the first good day
  after, flagged At risk. Labour is never overbooked by the planner.
- Crew size: a day only suits a job if at least its Mech/Elec people are in
  (rostered, not off, with planned-work time; each overtime/contractor/cover
  entry counts as one more). Multi-skilled people fill either trade's gap.
  Jobs share people through the day, so this is checked per job; the hours
  check covers the day's total. The crew must come from one shift (a Days and
  an Afternoons electrician are never in together); overtime/contractor/cover
  entries can join any shift. The Labour page shows each person's shift (D/A/N)
  and a "Shift cover" row; the Plan board shows the same per day.
- Allowed days: the most specific rule wins (Machine > Type > Group >
  Department); a dated rule beats an undated one at the same level. Every max-
  down rule must hold; any blackout blocks. Several jobs on one machine on the
  same day are allowed (one stop), and don't break a minimum-gap rule.
- Max machines per week: machines in the scope with a job that Saturday-Friday
  week (planned, or completed in it) may not exceed the limit.
- Do together (N days): a task due within N days before a stop already booked
  on its machine joins that stop; booking a job also brings the machine's other
  tasks due within N days onto the same stop (when rules and labour allow).
- Multi-skilled people are a shared pool that covers whichever trade is short.
- Apprentices (Setup > People, tick Apprentice) keep their shift pattern and
  absences and are counted each day ("+ 2 apprentices"), but add no hours or
  heads to the pool - the planner never relies on them.
- Saving an absence re-checks the jobs in its dates. A day that's now short
  gives up jobs (most slack first). A job moves straight away if the next good
  day is in the same week; otherwise the move waits for approval in Plan board
  > Changes. With no good day before due it's flagged At risk.
- Open-ended sickness with no expected return is planned as back 3 days on
  (Settings), and rolled on each night until Returned is pressed.
- Jobs not done by the end of the week they were first planned in become
  Missed (nightly). Moving a job never changes that week, so adherence is
  always against the original plan.


ADHERENCE
On time = done by the end of the week first planned in (early counts as on
time). Adherence % = on time / (on time + late + missed), i.e. planned less
cancelled, over weeks that have finished. Late and missed jobs carry a reason;
"Labour - absence" is filled in automatically when an absence caused it.
