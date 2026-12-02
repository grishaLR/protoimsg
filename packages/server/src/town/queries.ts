import type { Sql, JsonValue } from '../db/client.js';
import {
  townHouseStyle,
  townLayoutVersion,
  type TownHouseStyle,
  type TownPlacement,
  type TownSpace,
} from '@protoimsg/shared';

/**
 * Upsert an indexed layout (idempotent: Jetstream may replay). `updatedAt`
 * is the record's own: an older write never replaces a newer one, so a
 * late firehose event can't undo a fresher save read from the PDS.
 * Returns false when the stored layout was newer.
 */
export async function upsertTownLayout(
  sql: Sql,
  input: {
    did: string;
    space: TownSpace;
    placements: TownPlacement[];
    style: TownHouseStyle;
    /** The layout rules the placements have been brought up to (TOWN_LAYOUT_VERSION). */
    version: number;
    cid: string | null;
    updatedAt: Date;
  },
): Promise<boolean> {
  const rows = await sql`
    INSERT INTO town_layouts (did, space, placements, style, version, cid, updated_at, indexed_at)
    VALUES (${input.did}, ${input.space}, ${sql.json(input.placements as unknown as JsonValue)},
            ${input.style}, ${input.version}, ${input.cid}, ${input.updatedAt}, NOW())
    ON CONFLICT (did, space) DO UPDATE SET
      placements = EXCLUDED.placements,
      style = EXCLUDED.style,
      version = EXCLUDED.version,
      cid = EXCLUDED.cid,
      updated_at = EXCLUDED.updated_at,
      indexed_at = NOW()
    WHERE town_layouts.updated_at <= EXCLUDED.updated_at
    RETURNING did
  `;
  return rows.length > 0;
}

export async function deleteTownLayout(sql: Sql, did: string, space: TownSpace): Promise<void> {
  await sql`DELETE FROM town_layouts WHERE did = ${did} AND space = ${space}`;
}

/**
 * The indexed layout (placements as stored, still to be validated, and the
 * rules version they're up to), or null if never designed.
 */
export async function getTownLayout(
  sql: Sql,
  did: string,
  space: TownSpace,
): Promise<{
  placements: unknown;
  style: TownHouseStyle;
  version: number;
  updatedAt: Date;
} | null> {
  const rows = await sql<
    Array<{
      placements: unknown;
      style: string | null;
      version: number | null;
      updated_at: Date;
    }>
  >`
    SELECT placements, style, version, updated_at
    FROM town_layouts WHERE did = ${did} AND space = ${space}
  `;
  const row = rows[0];
  return row
    ? {
        placements: row.placements,
        style: townHouseStyle(row.style),
        version: townLayoutVersion(row.version),
        updatedAt: row.updated_at,
      }
    : null;
}
