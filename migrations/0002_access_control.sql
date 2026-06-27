-- 0002_access_control.sql — indexes to support efficient access control queries.

-- Index on resource_shares.user_id to speed up lookups of which resources
-- are shared with a specific user. This is critical for the access control query
-- that LEFT JOINs on (r.id = rs.resource_id AND rs.user_id = $userId).
-- Without this index, PostgreSQL would need to scan the entire resource_shares
-- table for each user, causing O(n) performance scaling.
CREATE INDEX IF NOT EXISTS idx_resource_shares_user_id ON resource_shares(user_id);

-- Index on users.role for admin visibility filtering.
-- Used in access control query: WHERE ... OR u.role = 'admin'
CREATE INDEX IF NOT EXISTS idx_users_role ON users(role);
