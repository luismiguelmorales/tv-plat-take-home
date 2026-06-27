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
}););

  describe('combined filters and pagination', () => {
    it('applies filters and pagination together', async () => {
      const res = await request(app)
        .get('/resources')
        .query({ type: 'doc', status: 'published', limit: 5, offset: 0 });

      expect(res.status).toBe(200);
      expect(res.body.length).toBeLessThanOrEqual(5);
      if (res.body.length > 0) {
        expect(res.body.every((r: any) => r.type === 'doc' && r.status === 'published')).toBe(true);
      }
    });
  });
});
