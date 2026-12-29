-- How many pictures a report has, so the panel's list reads no issue's body. NULL: made before
-- this was kept, and the list says nothing of it.
ALTER TABLE reports ADD COLUMN pictures INTEGER;
