# Promotion sheet metadata

The visible CAMPAIGN DETAILS box occupies D2:D5 on numbered promotion tabs and both templates, except OF Terms, which uses E2:E5 because column D is narrow. Every field is a normal visible cell value. Do not add cell notes, hidden duplicate tags, or change the account-table column widths to fit the box.

| Row | Cell value |
|---|---|
| 2 | CAMPAIGN DETAILS |
| 3 | CAMPAIGN ID: followed by the stable batch identifier |
| 4 | WEEK START: followed by the assigned reporting-week Monday (ISO YYYY-MM-DD, Europe/London) |
| 5 | WEEK CUTOFF: historical batch metadata (does not override the assigned reporting week) |

The sheet's assigned WEEK START controls every paid booking in that batch. Individual payment or publication dates never move a booking to another reporting week. Keep PAID DATE separate for bookkeeping. To place a booking in another week, use that week's campaign sheet. Preserve existing cutoff metadata for compatibility. Weekly click cards and daily-click charts use the same paid tracked placements contributing spend in that week, with clicks recorded on their actual event dates. Older batches' later clicks remain in All Time lifetime reporting, not the current paid cohort's CPC. Views continue to use actual measured period gains. UNASSIGNED in both date fields means no verified classification. Template IDs and dates must be replaced for new batches. Legacy F3:G5 metadata remains readable for historical snapshots.

For both Guru RT batches, put the original post being retweeted in the normal final LINK column of each applicable row. Do not add a separate RT TARGET field. Older snapshots containing D6 RT TARGET remain readable for compatibility. Never infer a shared original from a reposter's own post or mark a retweet delivered merely because the original exists. Individual delivery is recorded using POSTED?, not a new post URL. Distinct paid bookings remain distinct, and shared original views are not multiplied. Leave unverified source links empty until confirmed. The row-level original URL is the standard for all current batches.

Supported source IDs remain explicit. Malformed or mismatched metadata fails closed to the last verified source. No changes to clicks, payment amounts, acquisition outcomes or publication timestamps.


**Paid-only ledger:** Every spend total is recomputed from canonical placement rows where the source payment flag is the boolean `true` and the row is not planned. Publication does not determine payment. Prices, unpaid commitments, planned allocations and separate boosted-original spend are excluded. An aggregate without paid-row evidence is unavailable, never a substitute for that evidence. Missing costs stay unknown. The same rules apply to future connected campaign sources.


## Louis Experiments
The independently reported `LOUIS_EXPERIMENTS` source is X Accounts 19 (gid 1900192026). The source's visible WEEK START assigns every booking to its reporting week. Each row is a distinct booking, including repeat publishers. Video posts and weekly reply packages are distinguished by NOTES; the requested reply count is parsed from the notes. Use the final LINK cell for exact own-post/reply status URLs (one or several separated by whitespace/newlines). POSTED? records the package's completion; individually recorded replies can be measured before completion. One package has one paid cost and one tracking link, not a cost per reply. The earliest recorded reply is the link attribution start; count its Short.io clicks once for the package. Reused links across distinct bookings or campaigns have ambiguous attribution and are excluded from publisher-level click totals. Never copy lifetime links or guessed conversions to another booking. Conversions remain unavailable without verified attribution. Additional weekly tabs need an explicit source mapping; do not move or infer a week from row payment dates.
