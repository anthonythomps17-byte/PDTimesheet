FRONTEND V2 + SQL HOLIDAY GROUPS LOGIC PACK

Copy the frontend files into:
C:\Users\TA10044\Desktop\ProcessDevelopmentApp\Frontend_V2

Overwrite existing files.

Then run this SQL script in SSMS against ProcessDevelopment_QA:
sql_holiday_groups_max_people_off.sql

What this release does:
1. Adds database holiday groups:
   - Process Development
   - Engineering
   - Managers

2. Adds user-to-holiday-group assignment table.

3. Adds SQL trigger:
   - blocks holiday bookings if max people off is exceeded
   - checks by group
   - checks each working day in the requested booking
   - ignores weekends
   - ignores bank holidays
   - counts annual leave and extra-hours leave as people off

4. Rebuilds Admin V2:
   - Holiday Groups editor
   - Max people off editor
   - Active/inactive group selector
   - User assignment to holiday group
   - API output panel

Expected API endpoints:
- GET  /api/admin/overview
- POST /api/admin/holiday-groups/save
- POST /api/admin/user-holiday-groups/save

If Admin says API route not available:
- the SQL protection still works
- send me the browser console/API error
- I will align the frontend to your actual API route names or provide the backend endpoint pack next.
