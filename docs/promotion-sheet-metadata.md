# Promotion sheet metadata

The master promotion workbook has a standard F3:G5 block on every numbered promotion tab and both templates.

| Cell | Meaning |
|---|---|
| G3 | Stable batch identifier, matching a supported campaign source |
| G4 | Assigned reporting-week Monday (ISO YYYY-MM-DD, Europe/London) |
| G5 | Inclusive latest actual payment date eligible for this historical batch-week classification |

These are reporting classifications, not individual payment dates. Keep PAID DATE separate, record it when marking a payment paid, and leave unknown historic dates blank. Later payments beyond a batch cutoff follow their actual payment dates. Do not change old cutoffs to the current date. UNASSIGNED in both date fields means no verified classification. Templates require new IDs and dates before use. No inferred week for an archived campaign.

The current GTA, OF Terms and Guru RT source readers validate these fields. Missing blocks in old snapshots retain historical rules; malformed or mismatched tagged active sources fail closed to last verified data. A new campaign still needs explicit supported routing. Do not duplicate an existing campaign identifier on another active tab. Guru RTs V1 and V2 are distinct bookings and share the Guru RTs reporting page; matching account handles or original posts must not deduplicate different paid placements. The metadata does not alter clicks, publication dates, payment amounts or public acquisition reporting.
