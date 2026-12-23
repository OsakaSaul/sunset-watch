-- Row 6617: where a new account came from, set once when the subscriber row is made (sign-up or first sign-in) and never
-- changed: the referrer host ("saashub.com"), the utm tags and the first page, sent by the page (public/scan/lib/came-from.js).
-- Nothing is stored in the visitor's browser. NULL = not known (typed address, a stripped referrer, or an account from before).
ALTER TABLE subscribers ADD COLUMN signup_referrer TEXT;
ALTER TABLE subscribers ADD COLUMN signup_utm_source TEXT;
ALTER TABLE subscribers ADD COLUMN signup_utm_medium TEXT;
ALTER TABLE subscribers ADD COLUMN signup_utm_campaign TEXT;
ALTER TABLE subscribers ADD COLUMN signup_landing TEXT;
