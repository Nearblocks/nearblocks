import { dbEvents } from '#libs/knex';
import { MetaContractToken, Raw } from '#types/types';

const CANDIDATE_BATCH = 3000;
const PROCESS_BATCH = 25;

type ScanCursor = { contract?: string; token?: string };

type ScanRow = MetaContractToken & {
  contract_errored: boolean;
  eligible: boolean;
};

type ScanOptions = {
  cursorKey: string;
  table: 'mt_base_meta' | 'nft_token_meta';
  type: 'mt' | 'nft';
};

const cursorFilter = (cursor?: ScanCursor) => {
  if (!cursor?.contract) return { bindings: [], sql: 'TRUE' };

  if (cursor.token === undefined) {
    return { bindings: [cursor.contract], sql: 'contract > ?' };
  }

  return {
    bindings: [cursor.contract, cursor.token],
    sql: '(contract, token) > (?, ?)',
  };
};

const nextScanCursor = (
  batch: ScanRow[],
  processed: ScanRow[],
  eligibleCount: number,
): ScanCursor => {
  const last = batch[batch.length - 1];

  if (eligibleCount > PROCESS_BATCH) {
    const lastProcessed = processed[processed.length - 1];

    return { contract: lastProcessed.contract, token: lastProcessed.token };
  }

  if (batch.length < CANDIDATE_BATCH || !last) return {};

  if (last.contract_errored) return { contract: last.contract };

  return { contract: last.contract, token: last.token };
};

export const collectTokenMetaBatch = async ({
  cursorKey,
  table,
  type,
}: ScanOptions): Promise<MetaContractToken[]> => {
  const cursorRow = await dbEvents('settings').where('key', cursorKey).first();
  const filter = cursorFilter(cursorRow?.value as ScanCursor | undefined);

  const { rows: batch } = await dbEvents.raw<Raw<ScanRow>>(
    `
      WITH candidates AS (
        SELECT
          contract,
          token
        FROM
          ${table}
        WHERE
          modified_at IS NULL
          AND ${filter.sql}
        ORDER BY
          contract,
          token
        LIMIT
          ?
      ),
      flagged AS (
        SELECT
          contract,
          token,
          EXISTS (
            SELECT
              1
            FROM
              errored_contracts ec
            WHERE
              ec.contract = candidates.contract
              AND ec.type = ?
              AND ec.token IS NULL
              AND ec.attempts >= 3
          ) AS contract_errored
        FROM
          candidates
      )
      SELECT
        contract,
        token,
        contract_errored,
        NOT contract_errored
        AND NOT EXISTS (
          SELECT
            1
          FROM
            errored_contracts ec
          WHERE
            ec.contract = flagged.contract
            AND ec.type = ?
            AND ec.token = flagged.token
            AND ec.attempts >= 3
        ) AS eligible
      FROM
        flagged
      ORDER BY
        contract,
        token
    `,
    [...filter.bindings, CANDIDATE_BATCH, type, type],
  );

  const eligible = batch.filter((row) => row.eligible);
  const processed = eligible.slice(0, PROCESS_BATCH);

  await dbEvents('settings')
    .insert({
      key: cursorKey,
      value: nextScanCursor(batch, processed, eligible.length),
    })
    .onConflict('key')
    .merge();

  return processed.map(({ contract, token }) => ({ contract, token }));
};
