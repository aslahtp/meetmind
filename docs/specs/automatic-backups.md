# 4.27: Automatic backups and crash safety

**Status:** built. **Size:** L. Part of the [roadmap](../ROADMAP.md). How it works in the code is in [ARCHITECTURE.md, section 6.4](../ARCHITECTURE.md).

## Problem

- Backups existed since 4.25.0, but only for people who remembered to click a button.
- Every change rewrote the whole meetings file in place, so a crash or power cut at the wrong moment could damage every meeting. MeetMind had no way back from that.
- Restoring added every missing meeting, including ones deleted on purpose, and couldn't undo a bad edit.

## Decisions

| Topic | Decision | Why |
|---|---|---|
| Where | This computer by default, plus an optional folder | Works with no setup. A folder that syncs covers a lost laptop without a cloud login in MeetMind. |
| Password for the folder | Offered with the reason, can be skipped | A forgotten password can't be recovered, so forcing one could lose everything. |
| API keys | Only in copies with a password | A plain copy may be readable by others. |
| Audio | Never in automatic backups | About 115 MB per hour of meeting. **Save a copy** can include it. |
| Schedule | After each meeting, daily (default), weekly, off; kept 30 days (default), 90 days or 1 year | |
| Deleted meetings | Stay in backups until those expire | Undoes a mistaken delete. The delete dialog says so, and one button deletes all automatic backups. |
| Restoring | Missing meetings are ticked, differing ones are not | Replacing something is always a choice, and a backup made just before is the way back. |

## Limits

- Backups on the same computer don't help if it is lost. Settings says so until a folder is chosen.
- MeetMind knows a copy reached the folder, not that OneDrive or iCloud uploaded it.
- The repair at startup covers meetings, not settings or API keys.
- On a Mac, an update may make macOS ask again for access to the folder, because the app isn't signed yet.
- Not tested: real OneDrive, Google Drive and iCloud folders, and a real power cut. Saving was tested by killing the process while it saved.

## Later, if people ask

- Audio in the second copy, each recording copied once.
- Repairing the settings file at startup.
