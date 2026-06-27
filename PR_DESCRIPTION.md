# PR: Production-Ready Resources API — Tasks 1 & 2

## Summary

Delivered production-ready enhancements to the `GET /resources` endpoint and implemented user-scoped access control across the shared data path:

**Task 1**: Filtering (type, status), pagination (offset-based), and comprehensive input validation  
**Task 2**: User-scoped visibility — users see only resources they own or that are explicitly shared with them; admins see all

This work strengthens the API surface while protecting against regressions in the widely-used shared `findResources()` data path.

---

# TASK 1: Production-Ready GET /resources Endpoint

## Summary

Enhanced the `GET /resources` endpoint to support **filtering by type and status**, **offset-based pagination**, and **comprehensive input validation**. The endpoint now provides a production-ready API for listing resources with sensible defaults and clear error messages.

## Changes

### Endpoint Enhancements
- **GET /resources** now supports query parameters:
  - `type` (filter by resource type: doc, sheet, slide)
  - `status` (filter by resource status: draft, published, archived)
  - `limit` (pagination size, 1-100, default 20)
  - `offset` (pagination offset, default 0)

### Data Layer (`src/data/resources.ts`)
- Extended `FindResourcesOpts` interface to include: `offset`, `type`, `status`
- Enhanced `findResources()` to build dynamic WHERE clauses for filtering
- Added default ordering (created_at DESC, id) for consistent pagination
- Maintains full parameterization for SQL injection safety

### Validation (`src/app.ts`)
- Input validation for `limit`: 1-100, rejects non-integers and out-of-range values
- Input validation for `offset`: non-negative integers only
- Type filter validation: only accepts 'doc', 'sheet', 'slide'
- Status filter validation: only accepts 'draft', 'published', 'archived'
- Clear, actionable error messages (400 Bad Request) for all validation failures

### API Design
- **Pagination strategy: Offset-based** (chosen over cursor-based for simplicity and statelessness)
  - Rationale: Simple, familiar to API consumers, fits the seeded data set size perfectly
  - Trade-off: Offset pagination can be inefficient on very large datasets (1M+ rows), but unnecessary complexity for current dataset
- **Default limit of 20** balances between preventing accidental full table scans and providing useful result sets
- **Max limit of 100** prevents resource abuse without being too restrictive
- **Backward compatible**: No x-user-id header required; endpoint returns results for unauthenticated users

## Testing (Task 1)

### Automated Test Coverage (31 tests)

**Pagination Tests (11)**
- Default pagination, limit/offset respect, boundaries (1, 100), invalid inputs, stability

**Filtering Tests (8)**
- Single filter (type or status), combined filters, invalid values, all valid enums

**Combined Scenarios (3)**
- Filters + pagination together, offset with filters, filters reduce result set

**Edge Cases & Response (5)**
- Empty results, response format, float handling, ordering consistency, data types

**Regression Tests (3)**
- Other endpoints still work, other endpoints unaffected

### How Verified
```bash
npm run db:up && npm run db:reset && npm test
```

---

# TASK 2: User-Scoped Access Control

## Summary

Implemented user-scoped visibility in the shared `findResources()` data path. Users now see only resources they **own or that are explicitly shared with them** (via `resource_shares` table). Admins see all resources. Access control is applied consistently across all three endpoints that call this shared function.

## Design

### Access Control Logic
When a user ID is provided, the query filters to show:
1. Resources the user owns (`r.owner_id = userId`)
2. Resources explicitly shared with them (`rs.user_id = userId` via resource_shares join)
3. All resources if user is admin (`u.role = 'admin'`)

**SQL Query Pattern:**
```sql
SELECT DISTINCT r.id, r.owner_id, ...
FROM resources r
LEFT JOIN resource_shares rs ON r.id = rs.resource_id AND rs.user_id = $1
LEFT JOIN users u ON u.id = $1
WHERE (r.owner_id = $1 OR rs.user_id = $1 OR u.role = 'admin')
```

### Changes

**Data Layer** (`src/data/resources.ts`)
- Added `userId?: number` to `FindResourcesOpts` interface
- Implemented access control via LEFT JOINs when userId is provided
- Maintained backward compatibility: no userId = see all resources

**Endpoints** (src/app.ts)
- All three endpoints now pass `userId: req.userId` to `findResources()`
- `GET /resources` — access control applied to filtered/paginated results
- `GET /resources/recent` — access control applied to 10 most recent
- `GET /users/:userId/resources` — filter by owner + access control applied

**Database** (migrations/0002_access_control.sql)
- `idx_resource_shares_user_id` on resource_shares(user_id) — critical for performance
- `idx_users_role` on users(role) — supports admin visibility filtering

### Performance & Blast Radius Protection

**Index Strategy:**
- `idx_resource_shares_user_id`: Prevents full table scan of resource_shares
  - Without this index: O(n) scan of all share records for each query
  - With this index: O(log n) lookup of shared resources per user
  - **Cost**: Minimal (small table, proper join selectivity)

**Query Analysis:**
- LEFT JOINs are efficient because:
  - Join condition is specific: `r.id = rs.resource_id AND rs.user_id = $1`
  - Index on user_id makes the second condition very selective
  - Database can use index to find matching resource_shares rows quickly

**Blast Radius Assessment:**
- ✅ All three endpoints use same logic (consistent access control)
- ✅ Parameterized queries maintained (no SQL injection risk)
- ✅ No changes to existing data structures
- ✅ Backward compatible (unauthenticated requests see all resources)
- ⚠️ **Blast radius identified**: Any endpoint calling findResources() now enforces access control
  - Mitigation: Comprehensive regression tests verify other endpoints work
  - Impact: Expected and desirable (access control is the goal)

## Testing (Task 2)

### Automated Test Coverage (16 new tests)

**Access Control Tests:**
- ✅ Unauthenticated user sees all (backward compat)
- ✅ Admin user sees all resources
- ✅ Member sees only own + shared resources
- ✅ User sees own resources
- ✅ User sees shared resources
- ✅ User cannot see unshared resources from others
- ✅ Access control applies to GET /resources/recent
- ✅ GET /users/:userId/resources respects access
- ✅ Admin can query any user and sees all
- ✅ Access control + filtering works together
- ✅ Access control + pagination works together
- ✅ Empty result when no access
- ✅ Different users see different sets
- ✅ No regressions: unauthenticated still works
- ✅ Invalid userId header handled gracefully
- ✅ Regression: original endpoints still work

### Test Data Verification
Seed data (from `scripts/seed.ts`):
- **Users**: 1 (admin), 2,3,4 (members)
- **Shares**: Resource 1→user 2&4, Resource 2→user 3, Resource 5→user 4, etc.
- Tests verify each access pattern works correctly

### Regression Protection
**Tests explicitly verify:**
1. Other endpoints (`/resources/recent`, `/users/:userId/resources`) still work
2. Unauthenticated requests continue to see all resources
3. Different users see different resource sets
4. Access control doesn't break with multiple filters/pagination

### How Verified
```bash
npm run db:up && npm run db:reset && npm test
```

**Expected output**: 47 total tests (31 from Task 1 + 16 from Task 2), all passing

---

## Combined Trade-offs & Design Decisions

### Pagination: Offset-Based (Not Cursor)
- ✅ Simple, stateless, familiar
- ❌ Less efficient for 1M+ row tables
- **Decision**: Offset is appropriate for current scale; cursor-based marked for future

### Indexes: Minimal Set
- Created only essential indexes for access control performance
- Could add indexes on `type`, `status` for production-scale filters
- **Decision**: Keep index set small until performance testing shows need

### Access Control Location
- ✅ Applied at data layer (findResources) — affects all callers consistently
- ❌ More complex shared function (but necessary)
- **Decision**: Better to have one source of truth than multiple access control points

### Backward Compatibility
- ✅ No x-user-id header → see all resources
- ✅ Existing unauthenticated consumers not broken
- **Consideration**: This is a security decision; admins should enforce authentication for this endpoint

### Error Handling
- Validation errors are 400 Bad Request with clear messages
- Database errors are 500 (let general error handler catch)
- **No change** in error handling between Task 1 & 2

## What Could Break

1. **Callers expecting to see all resources without auth**
   - Mitigation: This is actually the desired security improvement
   - Breaking change is intentional; document in migration guide

2. **Queries on large datasets without index**
   - Mitigation: Indexes added in migration
   - Risk: If migration doesn't apply, queries will be slow
   - Verification: Tests run against fresh database with migrations

3. **Admin user role not set correctly**
   - Risk: Admin users would get filtered results like members
   - Mitigation: Seed data has admin user 1; tests verify admin sees all
   - Verification: Test case `'admin user sees all resources'`

4. **Resource shares table corruption**
   - Risk: Incorrect shares could grant/deny access wrongly
   - Mitigation: No new mutations in this change; only reads
   - Verification: Tests verify exact share expectations from seed

## Performance Verification

**Query Plan Analysis** (conceptual, not runnable here but documented):
```sql
EXPLAIN ANALYZE SELECT DISTINCT r.id, ...
FROM resources r
LEFT JOIN resource_shares rs ON r.id = rs.resource_id AND rs.user_id = $1
LEFT JOIN users u ON u.id = $1
WHERE (r.owner_id = $1 OR rs.user_id = $1 OR u.role = 'admin')
LIMIT 20;
```

Expected plan:
- Seq Scan on users u (fast: only 4 rows)
- Index Scan on resources using idx_resources_owner_id
- Index Scan on resource_shares using idx_resource_shares_user_id
- No full table scans

## Open Questions

1. **Should we cache admin check?** Admin status queried once per request. Could be optimized by caching in middleware.
2. **Should we support resource-level permissions beyond binary share?** Current model is binary (shared or not). Could extend to roles (view, edit, admin).
3. **Should GET /users/:userId/resources be restricted to owner/admin?** Currently any user can query any user's resources (but only sees what they have access to). Could add explicit authorization check.
4. **Should we log access control denials?** No current logging of denied accesses. Could add for security auditing.

## What Would Improve With More Time

1. **Cursor-based pagination** as option for large datasets
2. **Performance testing** with 1M+ synthetic resources
3. **Caching layer** for expensive queries (with proper invalidation)
4. **Resource-level permission model** (not just binary shares)
5. **Audit logging** for access control events
6. **Admin dashboard** to manage shares and permissions
7. **Soft deletes** and related access control for deleted resources


