"""Batches say whether their best-before date is an estimate.

"Finish shopping" stocks every scanned line at once, with a date guessed from
what the product usually keeps. That guess must not be mistaken for a date
someone read on the pack: it is flagged, shown as such, and kept out of the
shelf-life learning. Existing batches all carry a real or absent date, so they
start at 0.

Numbering: the file name and VERSION move together, in the same commit.
"""

VERSION = 12

SQL = """
ALTER TABLE batch ADD COLUMN best_before_estimated INTEGER NOT NULL DEFAULT 0;
"""
