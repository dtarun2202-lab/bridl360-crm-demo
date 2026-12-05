-- Email search is "starts with". A btree on citext can't serve LIKE 'x%';
-- text_pattern_ops on the lowercased text can, so prefix search stays an index scan.
-- Deliberately not a partial index: the planner only uses an expression index's
-- statistics when the index covers the whole table, and without them it misjudges
-- how rare a match is and scans the newest-first index instead.
create index leads_email_prefix on leads (lower(email::text) text_pattern_ops);
