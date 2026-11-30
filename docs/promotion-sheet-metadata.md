# Promotion sheet metadata

The visible CAMPAIGN DETAILS box occupies D2:D5 on numbered promotion tabs and both templates, except OF Terms, which uses E2:E5 because column D is narrow. Every field is a normal visible cell value. Do not add cell notes, hidden duplicate tags, or change the account-table column widths to fit the box.

| Row | Cell value |
|---|---|
| 2 | CAMPAIGN DETAILS |
| 3 | CAMPAIGN ID: followed by the stable batch identifier |
| 4 | WEEK START: followed by the assigned reporting-week Monday (ISO YYYY-MM-DD, Europe/London) |
| 5 | WEEK CUTOFF: followed by the inclusive last eligible payment date |

The fields classify reporting weeks, not actual payment dates. Keep PAID DATE separate. Record the actual date when confirming a payment; leave unknown historical dates blank. Do not change historical cutoffs. UNASSIGNED in both date fields means no verified classification. Template IDs and dates must be replaced for new batches. Legacy F3:G5 metadata remains readable for historical snapshots.

Guru RT batches may have one shared original-post target in D6, as a cell hyperlink with display text starting RT TARGET: or plain text RT TARGET: followed by the exact original X status URL. Never infer a shared original from a reposter's own post or mark a retweet delivered merely because the original exists. Individual delivery is recorded using POSTED?, not a new post URL. Distinct paid bookings remain distinct, and shared original views are not multiplied. Leave unverified source links empty until confirmed. Existing row-level original URLs remain supported for older batches.

Supported source IDs remain explicit. Malformed or mismatched metadata fails closed to the last verified source. No changes to clicks, payment amounts, acquisition outcomes or publication timestamps.
