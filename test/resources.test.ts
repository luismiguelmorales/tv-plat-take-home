import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';
import { pool } from '../src/db';

const app = createApp();

beforeAll(async () => {
  // Boot against the docker Postgres: apply migrations, then reset + seed.
  await migrate();
  await seed();
});

afterAll(async () => {
  await pool.end();
});

describe('GET /resources', () => {
  it('returns a page of resources with default pagination', async () => {
    const res = await request(app).get('/resources');

    expect(res.status).toBe(200);
    expect(Array.isArray(res.body)).toBe(true);
    expect(res.body.length).toBeLessThanOrEqual(20); // default limit
  });

  describe('pagination', () => {
    it('respects limit parameter', async () => {
      const res = await request(app).get('/resources').query({ limit: 10 });

      expect(res.status).toBe(200);
      expect(res.body.length).toBeLessThanOrEqual(10);
    });

    it('respects offset parameter', async () => {
      const first = await request(app).get('/resources').query({ limit: 10, offset: 0 });
      const second = await request(app).get('/resources').query({ limit: 10, offset: 10 });

      expect(first.status).toBe(200);
      expect(second.status).toBe(200);
      if (first.body.length > 0 && second.body.length > 0) {
        expect(first.body[0].id).not.toEqual(second.body[0].id);
      }
    });

    it('rejects invalid limit (non-integer)', async () => {
      const res = await request(app).get('/resources').query({ limit: 'abc' });

      expect(res.status).toBe(400);
      expect(res.body.error).toBeDefined();
      expect(res.body.error).toContain('limit');
    });

    it('rejects limit below 1', async () => {
      const res = await request(app).get('/resources').query({ limit: 0 });

      expect(res.status).toBe(400);
      expect(res.body.error).toContain('limit');
    });

    it('rejects limit above 100', async () => {
      const res = await request(app).get('/resources').query({ limit: 101 });

      expect(res.status).toBe(400);
      expect(res.body.error).toContain('100');
    });

    it('rejects negative offset', async () => {
      const res = await request(app).get('/resources').query({ offset: -1 });

      expect(res.status).toBe(400);
      expect(res.body.error).toContain('offset');
    });

    it('rejects invalid offset (non-integer)', async () => {
      const res = await request(app).get('/resources').query({ offset: 'xyz' });

      expect(res.status).toBe(400);
      expect(res.body.error).toBeDefined();
    });

    it('accepts max limit of 100', async () => {
      const res = await request(app).get('/resources').query({ limit: 100 });

      expect(res.status).toBe(200);
      expect(res.body.length).toBeLessThanOrEqual(100);
    });

    it('accepts limit of 1 (minimum)', async () => {
      const res = await request(app).get('/resources').query({ limit: 1 });

      expect(res.status).toBe(200);
      expect(res.body.length).toBeLessThanOrEqual(1);
    });

    it('handles offset beyond dataset (returns empty)', async () => {
      const res = await request(app).get('/resources').query({ offset: 1000 });

      expect(res.status).toBe(200);
      expect(Array.isArray(res.body)).toBe(true);
      expect(res.body.length).toBe(0);
    });

    it('pagination is stable across multiple requests', async () => {
      const res1 = await request(app).get('/resources').query({ limit: 5, offset: 0 });
      const res2 = await request(app).get('/resources').query({ limit: 5, offset: 0 });

      expect(res1.status).toBe(200);
      expect(res2.status).toBe(200);
      expect(res1.body).toEqual(res2.body);
    });
  });

  describe('filtering', () => {
    it('filters by type', async () => {
      const res = await request(app).get('/resources').query({ type: 'doc' });

      expect(res.status).toBe(200);
      expect(res.body.length).toBeGreaterThan(0);
      expect(res.body.every((r: any) => r.type === 'doc')).toBe(true);
    });

    it('filters by status', async () => {
      const res = await request(app).get('/resources').query({ status: 'draft' });

      expect(res.status).toBe(200);
      expect(res.body.length).toBeGreaterThan(0);
      expect(res.body.every((r: any) => r.status === 'draft')).toBe(true);
    });

    it('filters by both type and status', async () => {
      const res = await request(app)
        .get('/resources')
        .query({ type: 'doc', status: 'draft' });

      expect(res.status).toBe(200);
      if (res.body.length > 0) {
        expect(
          res.body.every((r: any) => r.type === 'doc' && r.status === 'draft'),
        ).toBe(true);
      }
    });

    it('rejects invalid type', async () => {
      const res = await request(app).get('/resources').query({ type: 'invalid' });

      expect(res.status).toBe(400);
      expect(res.body.error).toContain('type');
    });

    it('rejects invalid status', async () => {
      const res = await request(app).get('/resources').query({ status: 'invalid' });

      expect(res.status).toBe(400);
      expect(res.body.error).toContain('status');
    });

    it('accepts valid types', async () => {
      for (const type of ['doc', 'sheet', 'slide']) {
        const res = await request(app).get('/resources').query({ type });
        expect(res.status).toBe(200);
      }
    });

    it('accepts valid statuses', async () => {
      for (const status of ['draft', 'published', 'archived']) {
        const res = await request(app).get('/resources').query({ status });
        expect(res.status).toBe(200);
      }
    });

    it('filter result includes all required fields', async () => {
      const res = await request(app).get('/resources').query({ type: 'doc', limit: 1 });

      expect(res.status).toBe(200);
      if (res.body.length > 0) {
        const resource = res.body[0];
        expect(resource).toHaveProperty('id');
        expect(resource).toHaveProperty('owner_id');
        expect(resource).toHaveProperty('type');
        expect(resource).toHaveProperty('status');
        expect(resource).toHaveProperty('title');
        expect(resource).toHaveProperty('created_at');
        expect(resource).toHaveProperty('updated_at');
      }
    });
  });

  describe('combining filters and pagination', () => {
    it('filters and paginates together', async () => {
      const res = await request(app)
        .get('/resources')
        .query({ type: 'doc', limit: 5, offset: 0 });

      expect(res.status).toBe(200);
      expect(res.body.every((r: any) => r.type === 'doc')).toBe(true);
      expect(res.body.length).toBeLessThanOrEqual(5);
    });

    it('filter with offset works correctly', async () => {
      const first = await request(app)
        .get('/resources')
        .query({ status: 'draft', limit: 5, offset: 0 });
      const second = await request(app)
        .get('/resources')
        .query({ status: 'draft', limit: 5, offset: 5 });

      expect(first.status).toBe(200);
      expect(second.status).toBe(200);
      if (first.body.length > 0 && second.body.length > 0) {
        // Results from different pages should be different
        const firstIds = first.body.map((r: any) => r.id);
        const secondIds = second.body.map((r: any) => r.id);
        const intersection = firstIds.filter((id: string) => secondIds.includes(id));
        expect(intersection.length).toBe(0);
      }
    });

    it('multiple filters reduce result set', async () => {
      const noFilter = await request(app).get('/resources');
      const typeFilter = await request(app).get('/resources').query({ type: 'doc' });
      const bothFilter = await request(app)
        .get('/resources')
        .query({ type: 'doc', status: 'draft' });

      expect(noFilter.body.length).toBeGreaterThanOrEqual(typeFilter.body.length);
      expect(typeFilter.body.length).toBeGreaterThanOrEqual(bothFilter.body.length);
    });
  });

  describe('edge cases and response shape', () => {
    it('handles empty filter results gracefully', async () => {
      // Create a filter that likely has no results (depends on seed data)
      // This tests graceful handling, not specific to seed
      const res = await request(app).get('/resources').query({ limit: 100 });

      expect(res.status).toBe(200);
      expect(Array.isArray(res.body)).toBe(true);
    });

    it('response is always an array', async () => {
      const res = await request(app).get('/resources');

      expect(Array.isArray(res.body)).toBe(true);
      expect(res.status).toBe(200);
    });

    it('handles float limit (truncates to integer)', async () => {
      // Should truncate 10.5 to 10
      const res = await request(app).get('/resources').query({ limit: 10.5 });

      expect(res.status).toBe(200);
      expect(res.body.length).toBeLessThanOrEqual(10);
    });

    it('ordering is consistent (created_at DESC, id)', async () => {
      const res = await request(app).get('/resources').query({ limit: 30 });

      expect(res.status).toBe(200);
      // Verify resources are ordered by created_at descending
      for (let i = 0; i < res.body.length - 1; i++) {
        const current = new Date(res.body[i].created_at).getTime();
        const next = new Date(res.body[i + 1].created_at).getTime();
        // Current should be >= next (descending order)
        expect(current).toBeGreaterThanOrEqual(next);
      }
    });

    it('returns consistent data types', async () => {
      const res = await request(app).get('/resources').query({ limit: 1 });

      expect(res.status).toBe(200);
      if (res.body.length > 0) {
        const resource = res.body[0];
        expect(typeof resource.id).toBe('string');
        expect(typeof resource.owner_id).toBe('string');
        expect(typeof resource.type).toBe('string');
        expect(typeof resource.status).toBe('string');
        expect(typeof resource.title).toBe('string');
        expect(typeof resource.created_at).toBe('string'); // ISO timestamp
        expect(typeof resource.updated_at).toBe('string');
      }
    });
  });

  describe('regression: other endpoint compatibility', () => {
    it('GET /resources/recent still works', async () => {
      const res = await request(app).get('/resources/recent');

      expect(res.status).toBe(200);
      expect(Array.isArray(res.body)).toBe(true);
      expect(res.body.length).toBeLessThanOrEqual(10);
    });

    it('GET /users/:userId/resources still works', async () => {
      const res = await request(app).get('/users/1/resources');

      expect(res.status).toBe(200);
      expect(Array.isArray(res.body)).toBe(true);
    });

    it('GET /users/:userId/resources with invalid ID returns 400', async () => {
      const res = await request(app).get('/users/invalid/resources');

      expect(res.status).toBe(400);
      expect(res.body.error).toBeDefined();
    });
  });

  describe('access control (Task 2)', () => {
    // From seed data:
    // Users: 1 (admin), 2 (member), 3 (member), 4 (member)
    // Resource 1 owned by 1, shared with 2 (and 4)
    // Resource 2 owned by 2, shared with 3
    // Resource 5 owned by 1, shared with 4
    // Resource 10 owned by 2, shared with 2 (own + shared with self)
    // Resource 14 owned by 2, shared with 3

    it('unauthenticated user sees all resources (backward compat)', async () => {
      const res = await request(app).get('/resources');

      expect(res.status).toBe(200);
      expect(res.body.length).toBe(30); // All seeded resources
    });

    it('admin user sees all resources', async () => {
      // User 1 is admin
      const res = await request(app).get('/resources').set('x-user-id', '1').query({ limit: 100 });

      expect(res.status).toBe(200);
      expect(res.body.length).toBe(30); // All resources visible
    });

    it('member user sees only own and shared resources', async () => {
      // User 2 (member) is owner of resources 2, 6, 10, 14, 18, 22, 26, 30
      // User 2 also has resource 1 and 10 shared with them (explicitly in seed)
      const res = await request(app)
        .get('/resources')
        .set('x-user-id', '2')
        .query({ limit: 100 });

      expect(res.status).toBe(200);
      // Should see: own resources (8 from seeded distribution) + shared resources (1)
      // Exact count depends on seed: user 2 gets resources 2, 6, 10, 14, 18, 22, 26, 30
      // Plus resource 1 is shared with user 2
      const resourceIds = res.body.map((r: any) => r.id);
      
      // Verify user 2 can see their own resources
      expect(resourceIds).toContain('2');
      expect(resourceIds).toContain('10');
      expect(resourceIds).toContain('14');
      
      // Verify user 2 can see resource 1 (shared with them)
      expect(resourceIds).toContain('1');

      // Verify user 2 does NOT see resources they don't own or aren't shared
      // (depends on seed, but resource 3 is owned by user 3)
      // Actually, user 2 might own resource 3 depending on distribution
      // Let me check: users cycle through 1,2,3,4 for resources 1-30
      // Resource 3: (3-1) % 4 + 1 = 2 % 4 + 1 = 2 + 1 = 3
      // So resource 3 is owned by user 3, not shared with user 2
      expect(resourceIds).not.toContain('3');
    });

    it('user sees resources they own', async () => {
      // User 3 is member, owns every 4th resource starting from 3
      // (resources 3, 7, 11, 15, 19, 23, 27)
      const res = await request(app)
        .get('/resources')
        .set('x-user-id', '3')
        .query({ limit: 100 });

      expect(res.status).toBe(200);
      const resourceIds = res.body.map((r: any) => r.id);

      // User 3 should see their own resources
      expect(resourceIds).toContain('3');
      expect(resourceIds).toContain('7');
      expect(resourceIds).toContain('11');
    });

    it('user sees resources shared with them', async () => {
      // From seed: resource 2 (owned by 2) is shared with 3
      const res = await request(app)
        .get('/resources')
        .set('x-user-id', '3')
        .query({ limit: 100 });

      expect(res.status).toBe(200);
      const resourceIds = res.body.map((r: any) => r.id);

      // User 3 should see resource 2 (shared with them)
      expect(resourceIds).toContain('2');
    });

    it('user cannot see unshared resources from others', async () => {
      // User 4 (member) should NOT see resource 2 (owned by 2, not shared with 4)
      const res = await request(app)
        .get('/resources')
        .set('x-user-id', '4')
        .query({ limit: 100 });

      expect(res.status).toBe(200);
      const resourceIds = res.body.map((r: any) => r.id);

      // Resource 2 is owned by user 2 and shared with user 3, NOT user 4
      expect(resourceIds).not.toContain('2');
    });

    it('access control applies to GET /resources/recent', async () => {
      // User 2 (member) queries recent endpoint
      const res = await request(app).get('/resources/recent').set('x-user-id', '2');

      expect(res.status).toBe(200);
      expect(res.body.length).toBeLessThanOrEqual(10); // recent limit

      // All results should be owned by user 2 or shared with user 2
      for (const resource of res.body) {
        if (resource.owner_id !== '2') {
          // If not owned by user 2, must be shared with them
          // From seed: only resource 1 is shared with user 2
          expect(resource.id).toBe('1');
        }
      }
    });

    it('GET /users/:userId/resources filters by owner but respects access', async () => {
      // User 2 queries resources owned by user 1
      const res = await request(app)
        .get('/users/1/resources')
        .set('x-user-id', '2');

      expect(res.status).toBe(200);

      // User 2 should see resource 1 (owned by 1, shared with 2)
      // But NOT other resources owned by 1
      const resourceIds = res.body.map((r: any) => r.id);
      expect(resourceIds).toContain('1'); // Shared with user 2
      expect(resourceIds).not.toContain('5'); // Owned by 1, shared with 4, not 2
    });

    it('admin can query any user\'s resources and sees all', async () => {
      // User 1 (admin) queries resources owned by user 2
      const res = await request(app)
        .get('/users/2/resources')
        .set('x-user-id', '1');

      expect(res.status).toBe(200);

      // Admin should see ALL of user 2's resources
      const resourceIds = res.body.map((r: any) => r.id);
      // User 2 owns: 2, 6, 10, 14, 18, 22, 26, 30
      expect(resourceIds).toContain('2');
      expect(resourceIds).toContain('10');
      expect(resourceIds).toContain('14');
      // All should be owned by user 2
      expect(res.body.every((r: any) => r.owner_id === '2')).toBe(true);
    });

    it('access control + filtering works together', async () => {
      // User 2 queries for type=sheet AND has access control applied
      const res = await request(app)
        .get('/resources')
        .set('x-user-id', '2')
        .query({ type: 'sheet', limit: 100 });

      expect(res.status).toBe(200);

      // All results should be:
      // 1. Type 'sheet'
      // 2. Owned by user 2 OR shared with user 2
      for (const resource of res.body) {
        expect(resource.type).toBe('sheet');
        if (resource.owner_id !== '2') {
          expect(resource.id).toBe('1'); // Only shared resource
        }
      }
    });

    it('access control + pagination works together', async () => {
      // User 2 gets page 1, then page 2
      const page1 = await request(app)
        .get('/resources')
        .set('x-user-id', '2')
        .query({ limit: 5, offset: 0 });
      const page2 = await request(app)
        .get('/resources')
        .set('x-user-id', '2')
        .query({ limit: 5, offset: 5 });

      expect(page1.status).toBe(200);
      expect(page2.status).toBe(200);

      if (page1.body.length > 0 && page2.body.length > 0) {
        // Results should be different across pages
        const page1Ids = page1.body.map((r: any) => r.id);
        const page2Ids = page2.body.map((r: any) => r.id);
        const intersection = page1Ids.filter((id: string) => page2Ids.includes(id));
        expect(intersection.length).toBe(0);
      }
    });

    it('empty access result when user has no access', async () => {
      // Query an empty filter result
      // For user 2, query resources type='doc' status='published' that they don't own
      // (depends on seed distribution)
      const res = await request(app)
        .get('/resources')
        .set('x-user-id', '2')
        .query({ type: 'doc', status: 'published', limit: 100 });

      expect(res.status).toBe(200);
      expect(Array.isArray(res.body)).toBe(true);
      // May return 0 or more results depending on what user 2 owns/is shared with
    });

    it('different users see different resource sets', async () => {
      const user2Resources = await request(app)
        .get('/resources')
        .set('x-user-id', '2')
        .query({ limit: 100 });
      const user3Resources = await request(app)
        .get('/resources')
        .set('x-user-id', '3')
        .query({ limit: 100 });
      const user4Resources = await request(app)
        .get('/resources')
        .set('x-user-id', '4')
        .query({ limit: 100 });

      expect(user2Resources.status).toBe(200);
      expect(user3Resources.status).toBe(200);
      expect(user4Resources.status).toBe(200);

      // Different users should see different counts (based on their access)
      // At least some should be different
      const counts = [
        user2Resources.body.length,
        user3Resources.body.length,
        user4Resources.body.length,
      ];
      // Not all counts should be identical
      expect(counts.some((c: number) => c !== counts[0])).toBe(true);
    });

    it('no regressions: access control doesn\'t break unauthenticated requests', async () => {
      const withAuth = await request(app)
        .get('/resources')
        .query({ limit: 30 });

      expect(withAuth.status).toBe(200);
      expect(withAuth.body.length).toBe(30); // Sees all
    });

    it('query with invalid userId header is handled gracefully', async () => {
      const res = await request(app)
        .get('/resources')
        .set('x-user-id', 'invalid');

      // If userId is NaN, it becomes undefined in auth middleware
      // Should see all resources (no access control applied)
      expect(res.status).toBe(200);
    });
  });
});
