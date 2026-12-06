# TODO

## Habit tracker

### Request

I am using an app called habit tracker.
In summary I can define daily habits and each day I get reminded to complete the habit.

I wanto to be able to replicate it in this project.
I want to be add a new namespace which allows me to define recurring notifications for each notification I want to be able to set a namespace to be filled and a quick entry value.

Every day I want to be able to see the pending items with a button which opens the item namespace and prepopulates the quick entry value.

## Plan

### Recommended design

- Reuse the existing append-only namespace and replication model; do not add a separate
  habit database or backend in the first implementation.
- Use a dedicated magic namespace named `namespaceHabitsV1` for habit definitions.
- Derive pending state from definitions and target namespace entries instead of storing a
  separate completion record.
- Keep missed days out of the backlog. A habit is pending only for the current local
  calendar day.
- Initial recurrence support is daily. Store a recurrence object or fields that default to
  `daily` so weekly/custom recurrence can be added later.
- Complete a habit when an entry is successfully submitted to its target namespace.
- Browser notifications are supplementary: show notifications while the PWA is open or
  available, but do not claim closed-app push support until a push backend is added.
- Browser notifications are controlled by an explicit checkbox in Config and default to
  disabled.

### Confirmed behavior

- Recurring notifications appear both in the app and as browser notifications.
- Daily reminders are checked when the app is first opened for the day.
- The device's local timezone determines the current habit day.
- Each habit has one fixed text quick-entry value.
- Opening the target namespace prepopulates the quick-entry field.
- Adding one target entry completes the habit for the current day.
- Do not create another pending entry after one matching entry exists for the same
  habit/day.
- Missed habits do not accumulate; they disappear at the next local day.

### Habit definition data

Store one append-only record per definition in `namespaceHabitsV1` with at least:

- `name`: display name shown on Home.
- `namespace`: target namespace to open.
- `quickEntry`: fixed value inserted into the target namespace quick-entry field.
- `recurrence`: `{ type: "daily" }` initially.
- `enabled`: whether the habit is active.
- Optional `createdAt` or existing message metadata as the source of creation time.

Use one latest-record lookup per namespace where configuration changes need to take effect,
following the existing pattern used by `namespaceConfigV1`. Keep raw-message editing
available for debugging and migration.

### API changes

1. Add constants and types for the habit magic namespace and habit definition records.
2. Add methods to read and write habit definitions through `ApiService`.
3. Add a method that returns today's pending habits:
   - normalize the current local date into `YYYY-MM-DD`;
   - read enabled daily habit definitions;
   - read each target namespace's entries;
   - determine whether any target entry represents completion for the current habit/day;
   - omit completed and disabled habits.
4. Add a completion lookup contract that can distinguish entries created today in the target
   namespace. Prefer a stable habit identifier in target entry data; if a definition predates
   that field, fall back to quick-entry matching for backward compatibility.
5. Preserve existing append, replication, compaction, and delete behavior. Habit
   definitions and target entries must remain ordinary replicated messages.

### UI changes

1. Add a dedicated habit management card to Config or a separate component opened from
   Config.
2. Provide fields for name, target namespace, fixed quick-entry value, recurrence (daily
   initially), and enabled status.
3. Validate that name and target namespace are non-empty and that quickEntry is a string.
4. Add a pending-habits section to Home above or beside existing namespace buttons.
5. Render only incomplete habits for the current local day.
6. Each pending habit is a button that opens the target namespace and passes:
   - target namespace;
   - display name;
   - configured quick-entry value.
7. Update `renderNamespace` to accept an optional initial quick-entry value and apply it
   after the field set is rendered. Existing quick-entry parsing must run normally.
8. Complete the habit only after `api.add()` succeeds. Refresh both the pending section and
   target namespace table immediately after submission.
9. Prevent repeated submissions for the same habit/day at the UI and derived-state levels.
10. Reuse existing card close behavior and keep no modal state outside the current screen.
11. Add a Config checkbox to enable or disable browser notifications. Persist this preference
    in local Config and default it to disabled for existing and new installations.

### Notifications

1. Keep an in-app pending-habits list as the primary reminder.
2. Add a Config checkbox that enables/disables browser notifications, persisted as a
   local Config preference named `BrowserNotifications` (or equivalent).
3. Default the preference to disabled, including when normalizing existing Config data.
4. Request browser notification permission only after a deliberate user gesture, such as
   saving Config with the checkbox enabled.
5. If permission is denied or notifications are unsupported, keep notifications disabled
   and show a clear status in Config; do not report the setting as successfully enabled.
6. Emit browser notifications only when both the Config preference is enabled and
   `Notification.permission === "granted"`.
7. When the app loads or becomes visible for the first time in a local day, notify only for
   habits that are still pending.
8. Avoid duplicate notifications within the same app session/day.
9. Do not schedule notifications for completed habits.
10. Turning the checkbox off must stop future browser notifications without affecting the
    in-app pending-habits list.
11. Do not add a push subscription or server sender until a later push/closed-app requirement
    is approved.

### Completion model

Use a target entry field such as `habitId` when possible. The target namespace entry created
by submitting the prefilled form can include the habit definition ID without changing the
existing visible fields. For entries created before that field exists:

- match the target namespace entry timestamp to the local day;
- match a serialized quick-entry value where practical;
- never mark entries as complete across different target namespaces.

No separate ADD/UPDATE/DELETE status messages are required for the initial implementation.
The pending list remains a derived view, so it stays consistent with replication and delete
operations.

### Testing

Add focused unit tests for:

- local-day formatting and rollover;
- daily recurrence with an enabled habit;
- filtering completed habits for today;
- excluding entries from another namespace or another day;
- fixed quick-entry prepopulation;
- completing a habit after target entry submission;
- not rendering a habit twice after a matching entry exists;
- backward compatibility for quick-entry matching.

Add a small e2e check only if the existing test harness can exercise the UI. Run the
smallest relevant Vitest and build commands after implementation.

### Implementation order

1. Add habit types and API helpers.
2. Add and test pending-state derivation.
3. Add the habit definition UI.
4. Add pending-habit buttons and namespace prepopulation.
5. Add a persisted Config preference and checkbox, then gate browser notification permission
   and use on that preference.
6. Add focused tests for default-off behavior and enabled/disabled permission handling, and
   run validation.


## Stale timestamp prevention

### Request 

When adding a new entry highlight the ts field time diff > 1h from now()

### Plan


## Local storage

The current implementation is a thin JSON wrapper around the browser’s `localStorage` in `localStorage.ts`. Its main limitations are:

- **No error handling or validation:** `get()` can throw if stored JSON is malformed; `set()` can throw if serialization fails or the browser denies the write (for example, due to quota limits). Parsed data is trusted without checking its shape.
- **Whole-value overwrites:** Each `set()` replaces the entire value for a key. There are no transactions or safe read-modify-write operations, so concurrent updates—such as from multiple tabs—can overwrite each other.
- **Fallback has edge cases:** `get()` uses `parsedValue || def`, so valid stored values like `false`, `0`, or `""` are treated as missing. Also, the default is typed as `Partial<T>` even though the adapter promises a full `T`; it is not merged with stored data.
- **Limited persistence scope:** Data is tied to this browser profile and site origin; it is not automatically backed up or shared across devices. Browser storage can also be cleared or restricted.


- **Sensitive data is not protected:** Values are stored as ordinary site-accessible data, not encrypted. In particular, configuration includes replication API keys in `config.ts`.
- **Browser-only and synchronous:** It accesses the global `localStorage` directly, so it requires a browser context and can block the main thread while serializing or reading large values.
- **Cache can become stale:** `withCache` never checks for changes made in another tab or elsewhere. The messages storage is wrapped with this cache in `index.ts`.


The adapter also has no built-in removal, migration/versioning, expiration, or cross-tab notification support.


### Plan

## Proposed plan

Keep **both backends** available and make the active message-store backend configurable. Store that setting in the existing config in `config.ts`, which is loaded from `localStorage` during startup in `index.ts`. This lets the app read the setting before it opens the selected message store.

1. **Add a backend setting** with `localStorage` as the default, so existing users continue using their current data.
2. **Implement an IndexedDB message store** alongside the existing localStorage store. Give both the same asynchronous interface: IndexedDB is asynchronous, and a shared interface avoids backend-specific behavior in the app.
3. **Update message operations and callers** in `api.ts` and related UI/replication code to await storage operations.
4. **Add explicit, two-way migration** in the settings UI in `components/config.ts`. Changing the active backend only selects it; it does not migrate automatically. Migration merges messages by ID, ignores duplicates, and retains the source data.
5. **Test compatibility and failure cases:** existing localStorage data remains usable by default; either backend can be selected; migration works in both directions, including duplicate IDs; and failed migrations report errors without deleting source data.

The main trade-off is that making message storage asynchronous touches more call sites than adding IndexedDB alone. That’s necessary to support both backends cleanly.

## Storage backend implementation

- Message storage now supports `localStorage` (the default) and IndexedDB.
- Select the active backend in Config. Changing it takes effect after the app reloads and does not migrate data automatically.
- Use the Config copy button to merge messages by ID into the other backend. The source remains intact; select that backend and reload to copy in the reverse direction.