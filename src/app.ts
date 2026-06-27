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
  // Supports query parameters:
  //   - type: filter by resource type (doc, sheet, slide)
  //   - status: filter by status (draft, published, archived)
  //   - limit: number of results (1-100, default 20)
  //   - offset: pagination offset (default 0)
  app.get('/resources', async (_req, res, next) => {
    try {
      // Parse and validate pagination parameters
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
  app.get('/resources/recent', async (_req, res, next) => {
    try {
      const resources = await findResources({ limit: 10, orderBy: 'created_at desc' });
      res.json(resources);
    } catch (err) {
      next(err);
    }
  });

  // GET /users/:userId/resources
  // Caller #3 of the shared findResources path.
  app.get('/users/:userId/resources', async (req, res, next) => {
    try {
      const ownerId = Number(req.params.userId);
      const resources = await findResources({ ownerId });
      res.json(resources);
    } catch (err) {
      next(err);
    }
  });

  return app;
}
