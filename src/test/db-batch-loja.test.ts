/**
 * Batch com `createSql(loja)`: o `SET LOCAL app.current_loja` injetado no início
 * da transação recebe um resultado do banco — esse resultado precisa ser
 * descartado para `results[i]` continuar correspondendo ao statement `i` de
 * quem chamou (bug real: list/add do inventário liam índices deslocados e
 * devolviam lote vazio / erro 500).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { neonMock } = vi.hoisted(() => ({ neonMock: vi.fn() }));
vi.mock('@neondatabase/serverless', () => ({ neon: neonMock }));

import { createSql } from '../../api/_lib/db';

interface Stmt {
  query: string;
  params?: unknown[];
}

function fakeDriver() {
  const state = { lastStmts: [] as Stmt[] };
  const driver = {
    state,
    query: vi.fn(async (query: string, params?: unknown[]) => [{ query, params }]),
    transaction: vi.fn(async (fn: (txn: { query: (q: string, p?: unknown[]) => unknown }) => unknown) => {
      // O driver real devolve 1 resultado por statement enviado (inclui o SET LOCAL).
      const stmts = fn({ query: (q: string, p?: unknown[]) => ({ query: q, params: p }) }) as Stmt[];
      state.lastStmts = stmts;
      return stmts.map((s) => [{ sent: s.query }]);
    }),
  };
  return driver;
}

const ENV_ANTIGO = process.env.NEON_DATABASE_URL;

beforeEach(() => {
  neonMock.mockReset();
  process.env.NEON_DATABASE_URL = 'postgres://fake:fake@fake.neon.tech/db';
});

afterEach(() => {
  if (ENV_ANTIGO === undefined) delete process.env.NEON_DATABASE_URL;
  else process.env.NEON_DATABASE_URL = ENV_ANTIGO;
});

describe('createSql(loja) — batch transacional', () => {
  it('descarta o resultado do SET LOCAL: results[i] corresponde ao statement i', async () => {
    neonMock.mockReturnValue(fakeDriver());
    const sql = createSql(103);

    const result = (await sql(
      [{ query: 'SELECT 1 AS a' }, { query: 'SELECT 2 AS b', params: [2] }],
      [],
      false,
    )) as { results: Array<{ rows: Array<{ sent: string }> }> };

    expect(result.results).toHaveLength(2);
    expect(result.results[0].rows[0].sent).toBe('SELECT 1 AS a');
    expect(result.results[1].rows[0].sent).toBe('SELECT 2 AS b');
  });

  it('o SET LOCAL vai interpolado como inteiro (o PG não aceita $1 em SET)', async () => {
    const driver = fakeDriver();
    neonMock.mockReturnValue(driver);
    const sql = createSql(103);

    await sql([{ query: 'SELECT 1 AS a' }], [], true);

    expect(driver.state.lastStmts[0].query).toBe('SET LOCAL app.current_loja = 103');
    expect(driver.state.lastStmts[0].query).not.toContain('$1');
    expect(driver.state.lastStmts[1].query).toBe('SELECT 1 AS a');
  });

  it('sem loja: nenhum statement extra é injetado e os índices não mudam', async () => {
    const driver = fakeDriver();
    neonMock.mockReturnValue(driver);
    const sql = createSql();

    const result = (await sql([{ query: 'SELECT 1 AS a' }], [], true)) as { results: Array<{ rows: Array<{ sent: string }> }> };

    expect(driver.state.lastStmts).toHaveLength(1);
    expect(result.results).toHaveLength(1);
    expect(result.results[0].rows[0].sent).toBe('SELECT 1 AS a');
  });
});
