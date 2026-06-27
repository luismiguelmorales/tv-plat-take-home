import { pool } from '../db';

export interface FindResourcesOpts {
  userId?: number; // Authenticated user for access control
  ownerId?: number;
  limit?: number;
  offset?: number;
  orderBy?: string;
  type?: string;
  status?: string;
}

export interface ResourceRow {
  id: string;
  owner_id: string;
  type: string;
  status: string;
  title: string;
  created_at: Date;
  updated_at: Date;
}

// SHARED PATH — used by multiple endpoints. Changing this affects all callers.
//
// ACCESS CONTROL: When userId is provided, filter to show only:
// - resources the user owns (owner_id = userId)
// - resources explicitly shared with them (via resource_shares table)
// - if user is admin, all resources
// 
// When userId is not provided, returns all resources (backward compatible).
export async function findResources(
  opts: FindResourcesOpts = {},
): Promise<ResourceRow[]> {
  const params: unknown[] = [];
  const whereClauses: string[] = [];

  let sql = `
    SELECT DISTINCT r.id, r.owner_id, r.type, r.status, r.title, r.created_at, r.updated_at
    FROM resources r
  `;

  // If userId is provided, apply access control via LEFT JOINs
  if (opts.userId !== undefined) {
    sql += `
    LEFT JOIN resource_shares rs ON r.id = rs.resource_id AND rs.user_id = $1
    LEFT JOIN users u ON u.id = $1
    `;
    params.push(opts.userId);

    // Access control: user sees own resources, shared resources, or (if admin) all
    whereClauses.push(`(r.owner_id = $1 OR rs.user_id = $1 OR u.role = 'admin')`);
  }

  // Additional filter by specific ownerId (used by GET /users/:userId/resources)
  if (opts.ownerId !== undefined) {
    params.push(opts.ownerId);
    whereClauses.push(`r.owner_id = $${params.length}`);
  }

  // Filter by type
  if (opts.type !== undefined) {
    params.push(opts.type);
    whereClauses.push(`r.type = $${params.length}`);
  }

  // Filter by status
  if (opts.status !== undefined) {
    params.push(opts.status);
    whereClauses.push(`r.status = $${params.length}`);
  }

  if (whereClauses.length > 0) {
    sql += ` WHERE ${whereClauses.join(' AND ')}`;
  }

  // orderBy is only ever passed internally (never from request input)
  if (opts.orderBy) {
    sql += ` ORDER BY ${opts.orderBy}`;
  } else {
    // Default ordering for consistent pagination
    sql += ` ORDER BY r.created_at DESC, r.id`;
  }

  if (opts.limit !== undefined) {
    params.push(opts.limit);
    sql += ` LIMIT $${params.length}`;
  }

  if (opts.offset !== undefined) {
    params.push(opts.offset);
    sql += ` OFFSET $${params.length}`;
  }

  const result = await pool.query<ResourceRow>(sql, params);
  return result.rows;
}
