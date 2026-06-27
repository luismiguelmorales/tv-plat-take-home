import express from 'express';
import { authStub } from './middleware/auth';
import { findResources } from './data/resources';

// Valid filter values
const VALID_TYPES = ['doc', 'sheet', 'slide'];
const VALID_STATUSES = ['draft', 'published', 'archived'];

// Pagination configuration
const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 100;

export function createApp() {
  const app = express();
  app.use(express.json());
  app.use(authStub);

  // GET /resources
  // Task 1: Enhanced endpoint with filtering, pagination, and input validation.
  // Task 2: Now enforces access control based on x-user-id header.
  app.get('/resources', async (_req, res, next) => {
    try {
      // Parse and validate pagination
      const limit = _req.query.limit ? parseInt(_req.query.limit as string, 10) : DEFAULT_LIMIT;
      const offset = _req.query.offset ? parseInt(_req.query.offset as string, 10) : 0;

      if (Number.isNaN(limit) || limit < 1 || limit > MAX_LIMIT) {
        return res.status(400).json({ error: `limit must be between 1 and ${MAX_LIMIT}` });
      }
      if (Number.isNaN(offset) || offset < 0) {
        return res.status(400).json({ error: 'offset must be a non-negative integer' });
      }

      // Validate type filter
      const type = _req.query.type as string | undefined;
      if (type !== undefined && !VALID_TYPES.includes(type)) {
        return res.status(400).json({ error: `type must be one of: ${VALID_TYPES.join(', ')}` });
      }

      // Validate status filter
      const status = _req.query.status as string | undefined;
      if (status !== undefined && !VALID_STATUSES.includes(status)) {
        return res.status(400).json({ error: `status must be one of: ${VALID_STATUSES.join(', ')}` });
      }

      const resources = await findResources({
        userId: _req.userId,
        limit,
        offset,
        type,
        status,
      });
      res.json(resources);
    } catch (err) {
      next(err);
    }
  });

  // GET /resources/recent
  // Caller #2 of the shared findResources path.
  // Task 2: Now respects access control based on x-user-id header.
  app.get('/resources/recent', async (_req, res, next) => {
    try {
      const resources = await findResources({
        userId: _req.userId,
        limit: 10,
        orderBy: 'created_at desc',
      });
      res.json(resources);
    } catch (err) {
      next(err);
    }
  });

  // GET /users/:userId/resources
  // Caller #3 of the shared findResources path.
  // Filters by owner, but respects access control: user can query any userId
  // but only sees resources they have access to (own or shared).
  // Admins can see any user's resources.
  app.get('/users/:userId/resources', async (req, res, next) => {
    try {
      const ownerId = Number(req.params.userId);
      const resources = await findResources({
        userId: req.userId,
        ownerId,
      });
      res.json(resources);
    } catch (err) {
      next(err);
    }
  });

  return app;
}
