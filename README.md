# PCG Projects

Perimeter Construction Group's app for running hotel projects during construction.
Hosted on GitHub Pages, backed by Firebase (Auth + Firestore + Storage).

**Current version: v0.7.8** (shown in the footer of every page)

## Module 1 — Rooms & QR codes

- **Room Types** – King, Double Queen, ADA King, Suite… Attach the typical-room sheets once
  (Room Layout, Electrical, Blocking, Millwork, FF&E, Other). Every room of that type shows them.
- **Rooms** – room number, floor, type, hand (as drawn / mirrored), notes, plus sheets for
  unique rooms. Bulk-add by pasting `number, type, M` lines.
- **QR labels** – each room gets a random code. Scanning opens `r.html?t=CODE`:
  - anyone can scan, no sign-in, and sees **only that room**, read-only;
  - "Issue new QR code" on a room turns its old label off.
  - Print page lays labels 2 across × 5 down, sized for Avery 5163/8163 (2"×4").
- **Floor Layouts** – full floor plan per level; drop color-coded pins (FF&E, Electrical,
  Blocking, Millwork, Plumbing, Mechanical, Access Panel, Other) with notes and a photo.
- **Users** – email/password or Google sign-in; new accounts wait for admin approval.

## Plan packages

Drawings are **not** stored in this (public) repo. Claude prepares a *plan package* (.zip with
`manifest.json` + cropped sheet images) from the drawing set; load it from **Projects → New from plan
package**, or a project's **Settings → Import plan package**. Re-importing an updated package updates
floors/types by name and rooms by number, and keeps each room's QR code, hand and notes.

## Demo mode

Until `js/config.js` has a real Firebase config, the app runs in demo mode with sample data
saved only in your browser (IndexedDB, so imported plan packages fit). "Sign out" in demo mode resets the demo data.

## Firebase setup (one time)

1. **Create the project** at <https://console.firebase.google.com> → Add project (e.g. `pcg-projects`).
   Upgrade to the **Blaze** plan (link your Google billing account) — Storage needs it.
2. **Add a web app**: Project settings → General → Your apps → `</>` Web.
   Copy the `firebaseConfig` values into `js/config.js`.
3. **Authentication** → Get started → Sign-in method → enable **Email/Password** and **Google**.
   Then Settings → Authorized domains → add `mattsshop.github.io`.
4. **Firestore Database** → Create database (production mode, region `us-east1` or nearest).
   Rules tab → paste `firestore.rules` → Publish.
5. **Storage** → Get started. Rules tab → paste `storage.rules` → Publish.
   (If it asks, allow Storage rules to read Firestore — needed to check approval.)
6. **Make yourself admin**: open the site, create your account (you'll see "Waiting for approval").
   In Firestore → `users` → your document → set `approved` = `true` and `role` = `"admin"`.
   Reload — you now see the **Users** link to approve everyone else.

## GitHub Pages

Settings → Pages → Deploy from branch → `main` / root. Site: `https://mattsshop.github.io/pcg-projects/`

## Releasing a new version

Run `python3 tools/bump.py X.Y.Z` — updates `js/config.js`, `version.json` and stamps `?v=X.Y.Z` on every module import so browsers fetch the new build.

## Data layout

```
users/{uid}                         name, email, approved, role
projects/{pid}                      name, code
projects/{pid}/floors/{fid}         name, order (level #), plan {url, path}
projects/{pid}/floors/{fid}/pins/*  x, y (0–1 on the plan), label, category, room, note, photo
projects/{pid}/types/{tid}          name, sheets [{tab, label, url, path}]
projects/{pid}/rooms/{rid}          number, floorId, typeId, mirrored, notes, token, sheets[]
scans/{token}                       public copy of one room for the QR scan page
```

## Versions

- **0.7.8** – Phomemo Bluetooth speed: next label starts as soon as the printer reports it finished (status 1a 0f 0c) instead of a fixed wait; new **Fastest (test)** speed with bigger send pieces.

- **0.7.7** – Phomemo Bluetooth on iPhone (Bluefy): recognises short channel IDs ("ff02"), asks for the print channel by exact ID, logs all channels — fixes "says printed but nothing prints".

- **0.7.6** – iPhone (Bluefy): Bluetooth IDs sent as full UUIDs; opens the full device list straight away (one request per tap), and after a failed filtered list the next tap goes straight to the full list.

- **0.7.5** – Phomemo Bluetooth on iPhone (Bluefy): falls back to an unfiltered printer list, tolerates browsers missing some Bluetooth functions, logs every step from the first tap, and always shows the error text.

- **0.7.4** – Tap your name at the top → *Set a password*: adds email/password sign-in to a Google account, for browsers where Google sign-in can't work (Bluefy on iPhone). Clear message when Google sign-in fails in such a browser.

- **0.7.3** – Phomemo Bluetooth: **Fast** speed option (shorter send pauses and waits, about half the time); works in iPhone Bluetooth browsers (Bluefy, WebBLE Safari extension) — iPhone Safari shows a hint to use Bluefy.

- **0.7.2** – Phomemo Bluetooth: if the printer drops the link after the status channel is turned on, reconnect without it; auto-reconnect and resend a label if the link drops mid-label; *Connection details* step log under the Print button.

- **0.7.1** – Phomemo Bluetooth fixes for M110 on Android: filtered printer list, waits for first-time pairing, retries the connection, keeps the printer after an error (no repeated pairing prompts), enables printer status notifications, and waits ≥2.5 s between labels so the printer doesn't feed blanks.

- **0.7.0** – Label printing: pick rooms from a checklist (All / None / by floor / type a range). New **Print straight to Phomemo by Bluetooth** (Chrome on Android or a computer; M110/M120/M200/M220 family) — prints the ticked labels one after another without Print Master. Better Print Master instructions when sharing only opens the app.

- **0.6.2** – PC label printing: *Rotate 90°* option for printers whose driver feeds wide labels (4×2, 4×3) in portrait — fixes labels printing sideways across 2 labels. Remembered per browser.

- **0.6.1** – Fix: PC label printing printed the whole screen when the browser had an old stylesheet cached. Print rules now ship with the print step, and `style.css` is version-stamped too.

- **0.6.0** – Label printer: *Print from this computer* (IDPRT SP410 or any desktop label printer) — one label per page at the chosen size through the browser print window. Added 4"×6", 4"×4", 4"×3", 4"×2" sizes.

- **0.5.1** – Label printer reworked like PCG Punch: *Build labels* first, then **Share PDF** / **Open PDF** (iPhone: Share PDF → Save to Files → import in Print Master). Sizes 50×80 (tall, default), 50×50, 40×40, 2"×2", 50×30, 40×30, 60×40, custom. Single-label pictures shared as JPEG (Phomemo doesn't load shared PNGs). Tall/square labels: Room # on top, type · floor, centered QR, project footer.

- **0.5.0** – Phomemo / thermal label printing: QR Labels → *Phomemo label printer* and Room → *Phomemo label*. Pick roll size (50×30, 40×30, 40×40, custom…), room range, PDF or pictures; sends to the Phomemo app via the phone's Share menu (Android & iPhone) or downloads on a computer. Labels are pure black/white at 203 dpi.

- **0.4.0** – Connected to Firebase project `pcg-projects` (demo mode off).

- **0.3.1** – Version shown at the top of every page; app detects a newer build and offers to load it (cache-busted module URLs via `tools/bump.py`); Delete button on project tiles for admins.

- **0.3.0** – Admins can delete a project (Settings → Delete project, type the name to confirm). Removes rooms, scan pages (QR labels stop working), types, floors, pins and uploaded files. Updated `firestore.rules`: only admins can delete the project record.

- **0.2.1** – Re-import replaces room notes that came from an earlier package; notes you typed are kept.

- **0.2.0** – Plan package import (zip or folder); Bathroom tab; each room shows its own spot on the
  floor plan first; room number tags on floor layouts (click to open the room); demo mode stores
  drawings in IndexedDB; zip reader bundled (js/vendor/jszip.min.js, MIT).
- **0.1.0** – First build: projects, room types, rooms, bulk add, room sheets, QR scan page,
  QR label printing, floor layouts with pins, user approval, demo mode.
