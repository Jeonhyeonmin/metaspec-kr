-- Stage 7 operations: RSS feed sources need domain/feed_url (used by operations API).
ALTER TABLE sources ADD COLUMN domain TEXT;
ALTER TABLE sources ADD COLUMN feed_url TEXT;
