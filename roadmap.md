# Roadmap

Open items from the GitHub import. Each waits on something only the owner can supply.

- [ ] Import existing records — waits on CSV/JSON exports of the application tables from the old database.
- [ ] Import existing staff accounts — waits on a users export (email/username and original user id). Old passwords cannot be moved; the Owner sets a new password for each person on the Users page.
- [ ] Import existing godown photos and payment proofs — waits on the files from the old storage.
- [ ] Confirm alarm notifications arrive on a real phone or desktop browser after publishing (cannot be exercised in the test browser).
- [ ] Decide when to switch over from the old site (mill-operationss.vercel.app).

## Plant and Silos

Tested in the preview on 19 Dec 2026 with one load taken through dry → cook → dry again; drying and cooking times and analysis stayed with the batch at every step.

- [ ] Verify Loading/Unloading on a live transfer — this remix has no open transfer or PB4 record to check.
- [ ] Polishing, Mill and Production Output screens have not been taken through the same hands-on test.
- [ ] Godown lots: unloading a dryer or cooker into the Godown (with a lot number) was not exercised in the test.

## Boilers

Cookers only steam; boilers boil. Boilers reuse the cooker steps (Issue to Boiler, BOILER, Unload to Silo) and appear in Silos and Storage.

- [ ] Add the boilers in Storage (type "Boiler") — the owner chose to create them.
- [ ] Take one load through Issue to Boiler → BOILER → Unload to Silo once a boiler exists; not exercised yet.
- [ ] Unloading a dryer or a cooker straight into a boiler (without a silo in between) is not offered yet.

## Phone layout

Tab bars scroll sideways on a phone and cards keep their size on VIEW BATCH (checked at phone width on every screen, 20 Dec 2026).

- [ ] Other phone layout problems the owner has noticed — waits on screenshots or the screen names.

## Quick badges and Settings

Badges for Moisture %, Deduction %, Bag Size and the +quantity steps are edited in the Settings tab (up to 4 each, or none). Settings can be given to any user.

- [ ] Telugu wording for the Settings screen and the new badge labels.

## Rate and amount on Pending Unloads

Pending Unloads has an optional Rate / qtl box (carried from New Paddy Intake) with the amount beside it; the saved rate fills Pending Amounts.
