# Resources API — Production-Ready Edition

A small REST API over PostgreSQL for managing resources (documents, sheets, slides) in a multi-tenant product. Built with TypeScript + Express + raw SQL.

**Status**: Task 1 complete (filtering, pagination, validation). Task 2 complete (user-scoped access control).

## Prerequisites

- Node.js 20+
- Docker (for the Postgres container)

## Quick Start

```bash
cp .env.example .env
npm install
npm run db:up      # Start Postgres in Docker
npm run db:reset   # Apply migrations + seed deterministic data
npm test           # Run full test suite
```

To run the server locally:
```bash
npm run dev        # Start server at http://localhost:3000
```

## Endpoints

### GET /resources ✅ (Task 1: Production Ready)
Returns a paginated, filterable list of resources with validation.

**Authentication**: x-user-id header (optional) — enables access control
- Without header: returns all resources (backward compatible)
- With header: returns only resources the user owns or can access

**Query Parameters:**
- `type` (optional): Filter by resource type. Valid values: `doc`, `sheet`, `slide`
- `status` (optional): Filter by status. Valid values: `draft`, `published`, `archived`
- `limit` (optional, default 20): Number of results per page. Valid range: 1-100
- `offset` (optional, default 0): Pagination offset (0-based). Must be non-negative

**Example Requests:**
```bash
# Get first page of resources (unauthenticated)
curl http://localhost:3000/resources

# Get resources as authenticated user (sees own + shared resources)
curl -H 'x-user-id: 2' http://localhost:3000/resources

# Get page 2 with custom page size
curl http://localhost:3000/resources?limit=10&offset=10

# Filter by type and status
curl http://localhost:3000/resources?type=doc&status=draft

# Combine filtering, pagination, and auth
curl -H 'x-user-id: 2' 'http://localhost:3000/resources?type=sheet&status=published&limit=50&offset=0'
```

**Response:**
```json
[
  {
    "id": "1",
    "owner_id": "1",
    "type": "doc",
    "status": "draft",
    "title": "doc #1",
    "created_at": "2024-01-01T00:01:00.000Z",
    "updated_at": "2024-01-01T00:01:00.000Z"
  }
  // ...
]
```

**Error Responses:**
- `400 Bad Request` with error message if validation fails
  ```json
  { "error": "limit must be between 1 and 100" }
  ```

**Access Control (Task 2):**
- **Unauthenticated**: Can see all resources
- **Authenticated member**: Can see resources they own + resources explicitly shared with them
- **Authenticated admin**: Can see all resources
  - Admin role determined by `role = 'admin'` in users table

### GET /resources/recent ✅ (Task 2: Access Control)
Returns 10 most recently created resources, filtered by user's access.

**Authentication**: x-user-id header (optional) — enables access control
- Respects same access rules as GET /resources

### GET /users/:userId/resources ✅ (Task 2: Access Control)
Returns resources owned by a specific user, filtered by requester's access.

**Authentication**: x-user-id header (optional) — enables access control
- Member can see target user's resources only if they own or can access them
- Admin can see any user's resources
- Unauthenticated users see all target user's resources (backward compatible)

## Design Decisions

### Pagination Strategy: Offset-Based

**Why offset-based (limit + offset)?**
- Simple and stateless: no need for cursor tokens
- Familiar to API consumers (standard in most REST APIs)
- Works well with current dataset size (30 seeded items)
- Easy to implement and test

**Trade-off**: Offset pagination can be inefficient on very large datasets (1M+ rows) due to the database scanning all rows up to the offset. For production-scale data, cursor-based pagination would be better, but that's premature optimization for this use case.

**Configuration:**
- Default limit: 20 (balance between safety and usability)
- Max limit: 100 (prevent resource abuse without being overly restrictive)

### Input Validation

- **Location**: Validation happens at the HTTP handler level (src/app.ts), not in the data layer
- **Rationale**: HTTP concerns (request validation, status codes) are separate from data layer concerns
- **Constraints**:
  - Type: must be one of ['doc', 'sheet', 'slide'] (from schema CHECK constraint)
  - Status: must be one of ['draft', 'published', 'archived'] (from schema CHECK constraint)
  - Limit: 1-100 (prevent extremes)
  - Offset: non-negative integers only

### SQL Query Design

- **Parameterized queries**: All user inputs are parameterized to prevent SQL injection
- **Dynamic WHERE clauses**: Built as an array and joined with AND for multiple filters
- **Default ordering**: `created_at DESC, id` for consistent pagination (secondary id prevents duplicates when multiple resources have same created_at)
- **Efficient for current scale**: No indexes on type/status needed (only 30 rows); would add for production data

## Testing

Run the test suite:
```bash
npm test
```

### Test Coverage
- **20+ test cases** covering pagination, filtering, and validation
- **Edge cases**: invalid inputs, boundary values, combined filters
- **Regression tests**: Verify other endpoints still work correctly

See [PR_DESCRIPTION.md](./PR_DESCRIPTION.md) for detailed testing strategy and verification steps.

## API Contracts

### Backward Compatibility
- No x-user-id header required; endpoint works for unauthenticated requests
- Existing code calling GET /resources without parameters continues to work (returns first 20 items)
- New endpoints are purely additive

### Response Stability
- Endpoint returns JSON array (not paginated object with metadata) for simplicity
- Could be extended to return `{items: [], total: N, page: X}` in v2 if needed

## Architecture

```
src/
  app.ts              - HTTP endpoints and validation logic
  data/resources.ts   - Data layer with findResources() function
  middleware/auth.ts  - Authentication stub
  db.ts              - Database connection pool
  index.ts           - Server initialization

test/
  resources.test.ts   - Comprehensive test suite

migrations/
  0001_init.sql      - Schema and baseline indexes
  0002_access_control.sql - (Task 2: indexes for access control)
```

### Database Schema

```sql
-- Users in the system
CREATE TABLE users (
  id   bigint PRIMARY KEY,
  name text NOT NULL,
  role text NOT NULL CHECK (role IN ('member', 'admin'))
);

-- Resources (content items)
CREATE TABLE resources (
  id         bigint PRIMARY KEY,
  owner_id   bigint NOT NULL REFERENCES users(id),
  type       text NOT NULL,        -- one of: doc, sheet, slide
  status     text NOT NULL,        -- one of: draft, published, archived
  title      text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Explicit sharing table (Task 2: access control)
CREATE TABLE resource_shares (
  resource_id bigint NOT NULL REFERENCES resources(id),
  user_id     bigint NOT NULL REFERENCES users(id),
  PRIMARY KEY (resource_id, user_id)
);

-- Indexes
CREATE INDEX idx_resources_owner_id ON resources(owner_id);
CREATE INDEX idx_resource_shares_user_id ON resource_shares(user_id);  -- Task 2: critical for performance
CREATE INDEX idx_users_role ON users(role);                           -- Task 2: for admin filtering
```

**Access Control Model (Task 2):**
- User can access a resource if:
  1. They own it (owner_id = user_id), OR
  2. It's explicitly shared with them (via resource_shares), OR
  3. They are an admin (role = 'admin')
- Uses LEFT JOINs to resource_shares and users tables for efficient filtering
- Indexes prevent full table scans on large datasets

## Scripts

| Script             | What it does                                    |
|--------------------|------------------------------------------------ |
| `npm run db:up`    | Start Postgres container                        |
| `npm run db:down`  | Stop Postgres container                         |
| `npm run db:reset` | Apply migrations, seed deterministic test data  |
| `npm run dev`      | Run server with hot reload (tsx watch)          |
| `npm run build`    | Type-check and compile TypeScript to dist/      |
| `npm test`         | Run Vitest suite against live Postgres          |

## Technology Stack

- **Runtime**: Node.js 20+ with TypeScript
- **Framework**: Express 4.x
- **Database**: PostgreSQL 14+
- **Database Driver**: pg (node-postgres) with raw SQL
- **Testing**: Vitest + Supertest
- **SQL Migrations**: Plain .sql files (no ORM/migration framework)

**Why raw SQL over ORM?**
- Full control over query execution and performance
- Easy to review and understand database behavior
- No N+1 query problems or surprises from query builder
- Easier to reason about SQL performance and optimization
- Great for a small, focused API like this

## Troubleshooting

### Database connection refused
```bash
# Check if Postgres is running
docker ps | grep postgres

# Start it
npm run db:up

# Verify DATABASE_URL in .env
cat .env | grep DATABASE_URL
```

### Tests fail with database errors
```bash
# Reset the database
npm run db:reset

# Then run tests
npm test
```

### TypeScript compilation errors
```bash
# Type check
npm run build

# Fix any errors shown
```

## Tasks Completed

### ✅ Task 1: Production-Ready GET /resources
- Filtering by type and status (query parameters)
- Pagination (offset-based with limit)
- Comprehensive input validation
- 31 test cases covering pagination, filtering, and edge cases

### ✅ Task 2: User-Scoped Access Control
- Users see only resources they own or that are shared with them
- Admins see all resources
- Consistent access control across all endpoints
- Performance indexes: `idx_resource_shares_user_id`, `idx_users_role`
- 16 test cases covering access patterns, regressions, and blast radius protection
- Backward compatible: unauthenticated requests see all resources

## Future Enhancements

Potential improvements for production scale or evolved requirements:

### Adding New Resource Types or Statuses
1. Update schema CHECK constraints in `migrations/0001_init.sql`
2. Add corresponding values to `VALID_TYPES` and `VALID_STATUSES` in `src/app.ts`
3. Add test cases for the new values
4. Create a migration file for any schema changes

### Performance Considerations for Larger Datasets
With significantly more than 30 resources:

**Current Implementation (Tasks 1 & 2):**
1. ✅ Indexes on `resources(owner_id)`, `resource_shares(user_id)`, `users(role)` for access control
2. ✅ Parameterized queries prevent SQL injection
3. ✅ LEFT JOINs with indexed joins prevent full table scans

**Future Optimizations:**
1. Add indexes on `resources(type, status)` for filter performance with many resources
2. Consider cursor-based pagination instead of offset for 1M+ row tables
3. Add query result caching for stable result sets (with proper invalidation on write)
4. Profile with `EXPLAIN ANALYZE` to identify bottlenecks
5. Consider materialized views for common access patterns
6. Add database query logging for monitoring slow queries

### Security Considerations

**Current Implementation:**
- ✅ All SQL is parameterized (prevents SQL injection)
- ✅ x-user-id header validation (any value passes through; auth middleware validates)
- ✅ Role-based access control (member vs admin via users.role)
- ✅ Explicit sharing model (resource_shares table)

**Future Hardening:**
1. Implement real authentication (JWT tokens, OAuth, etc.)
2. Add audit logging for access control decisions
3. Implement time-based share expiration (TTL on shares)
4. Add permission levels beyond binary share (view, edit, delete)
5. Implement soft deletes for resources and shares
6. Add rate limiting to prevent abuse

## Questions or Issues?

- See [CHALLENGE.md](./CHALLENGE.md) for the original requirements
- See [PR_DESCRIPTION.md](./PR_DESCRIPTION.md) for detailed design decisions and testing strategy
- See [AI_LOG.md](./AI_LOG.md) for documentation of AI tool usage and verification process

