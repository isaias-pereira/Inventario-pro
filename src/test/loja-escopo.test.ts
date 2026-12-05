/**
 * Escopo por loja (multi-loja).
 *
 * O servidor aplica o filtro de loja a partir do token (`payload.loja`) em
 * todos os dados operacionais. Estes testes travam esse contrato: cada endpoint
 * filtra e grava pela loja do token — nunca pela loja que o cliente manda.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ApiRequest } from '../../api/_lib/http';

const { authenticateMock, createSqlMock, jwtSecretMock } = vi.hoisted(() => ({
  authenticateMock: vi.fn(),
  createSqlMock: vi.fn(),
  jwtSecretMock: vi.fn(() => 'segredo-de-teste'),
}));

vi.mock('../../api/_lib/auth', () => ({
  authenticate: authenticateMock,
  jwtSecret: jwtSecretMock,
}));

vi.mock('../../api/_lib/db', () => ({ createSql: createSqlMock }));

import manageValidade from '../../api/manage-validade';
import manageConsulta from '../../api/manage-consulta';
import manageInventory from '../../api/manage-inventory';
import manageMetas from '../../api/manage-metas';
import manageRebaixa from '../../api/manage-rebaixa';
import manageArrastao from '../../api/manage-arrastao';
import manageUsers from '../../api/manage-users';
import manageEmails from '../../api/manage-emails';

/** Uma chamada ao banco registrada. */
interface Chamada {
  text: string;
  params: unknown[];
}

/** Texto da query, seja tagged template (`sql\`...\``) ou query crua. */
function sqlText(query: unknown): string {
  if (typeof query === 'string') return query;
  if (Array.isArray(query)) return query.join(' ');
  return '';
}

/**
 * Respostas padrão do mock: as consultas de schema (existência da tabela,
 * contagem de órfãos) precisam devolver alguma coisa para o endpoint seguir.
 */
function responderPadrao(text: string): unknown[] {
  if (text.includes('to_regclass')) return [{ table_name: 'tabela' }];
  if (text.includes('COUNT(*)::int AS c')) return [{ c: 0 }];
  if (text.includes('information_schema.columns')) return [{ column_name: 'loja' }];
  // Upsert do `add` do inventário (1 batch): devolve o item gravado.
  if (text.includes('INSERT INTO shared_inventory') && text.includes('RETURNING')) {
    return [{ id: 'uuid-1', ean: '7891000315507', codigo: '123', descricao: 'LEITE', quantidade: 3, lote_numero: 29, categoria_codigo: null, secao: null }];
  }
  if (text.includes('MAX(numero)')) return [{ max: 0 }];
  // O lote aberto é do próprio usuário (Inventário por login). A guarda de
  // `shared_inventory` evita casar a subquery do lote dentro da query de itens.
  if (text.includes('FROM inventory_lotes') && text.includes("status = 'aberto'") && !text.includes('shared_inventory')) {
    return [{ numero: 29 }];
  }
  // Validação dos encarregados no cadastro/edição de usuário.
  if (text.includes('FROM public.app_users') && text.includes('username = ANY')) {
    return [{ username: 'isa', role: 'admin', loja: 103 }];
  }
  return [];
}

/**
 * Instala o mock de banco.
 *
 * `responder` devolve as linhas de cada query (por padrão, as respostas de
 * schema); as chamadas ficam registradas para o teste inspecionar o SQL.
 */
function installSql(responder: (text: string) => unknown[] = responderPadrao) {
  const chamadas: Chamada[] = [];
  const sql = vi.fn(async (query: unknown, ...rest: unknown[]) => {
    // Lote transacional: `sql([{ query, params }], [], true)`
    if (
      Array.isArray(query)
      && query.length > 0
      && typeof query[0] === 'object'
      && query[0] !== null
      && 'query' in (query[0] as object)
    ) {
      const itens = query as Array<{ query: string; params?: unknown[] }>;
      for (const item of itens) {
        chamadas.push({ text: item.query, params: item.params ?? [] });
      }
      // Retorna BatchResult de verdade (cada statement responde pelo responder).
      return { results: itens.map((item) => ({ rows: responder(item.query), rowCount: null })) };
    }
    const text = sqlText(query);
    // Tagged template: os valores interpolados chegam como argumentos.
    // Query crua: o segundo argumento é o array de parâmetros.
    const params = Array.isArray(query)
      ? rest
      : (Array.isArray(rest[0]) ? (rest[0] as unknown[]) : rest);
    chamadas.push({ text, params });
    return responder(text);
  });
  createSqlMock.mockReturnValue(sql);
  return { sql, chamadas };
}

/** Chamadas cujo SQL casa com o trecho informado. */
function chamadasCom(chamadas: Chamada[], trecho: string): Chamada[] {
  return chamadas.filter((chamada) => chamada.text.includes(trecho));
}

function fakeResponse() {
  const state = { status: 200, body: null as Record<string, unknown> | null, headers: {} as Record<string, string> };
  const res = {
    status(code: number) {
      state.status = code;
      return res;
    },
    setHeader(name: string, value: string) {
      state.headers[name.toLowerCase()] = value;
    },
    json(payload: unknown) {
      state.body = payload as Record<string, unknown>;
    },
    end(payload?: unknown) {
      state.body = typeof payload === 'string'
        ? JSON.parse(payload) as Record<string, unknown>
        : payload as Record<string, unknown>;
    },
  };
  return { res, state };
}

function request(body: Record<string, unknown>): ApiRequest {
  return { method: 'POST', headers: {}, body };
}

beforeEach(() => {
  authenticateMock.mockReset();
  createSqlMock.mockReset();
  // Admin da loja 103 (a loja vem assinada no token).
  authenticateMock.mockReturnValue({ sub: 'isa', role: 'admin', loja: 103, exp: 9999999999 });
});

describe('escopo por loja — Validade', () => {
  it('filtra a listagem pela loja do token', async () => {
    const { chamadas } = installSql();
    const { res, state } = fakeResponse();

    await manageValidade(request({ action: 'list_all' }), res);

    expect(state.status).toBe(200);
    const listagem = chamadasCom(chamadas, 'FROM validade_products v')[0];
    expect(listagem.text).toContain('v.loja = $1');
    expect(listagem.params).toContain(103);
  });

  it('grava a loja do token no item adicionado', async () => {
    const { chamadas } = installSql();
    const { res, state } = fakeResponse();

    await manageValidade(request({
      action: 'add',
      item: { ean: '7891000315507', codigo: '123', descricao: 'LEITE', validade: '2026-12-31T00:00:00.000Z' },
    }), res);

    expect(state.status).toBe(200);
    const insert = chamadasCom(chamadas, 'INSERT INTO validade_products')[0];
    expect(insert.text).toContain('loja');
    expect(insert.params).toContain(103);
  });

  it('não deixa editar item de outra loja', async () => {
    const { chamadas } = installSql();
    const { res } = fakeResponse();

    await manageValidade(request({
      action: 'remove',
      id: '11111111-1111-1111-1111-111111111111',
    }), res);

    const remocao = chamadasCom(chamadas, 'UPDATE validade_products SET status = false')[0];
    expect(remocao.text).toContain('loja =');
    expect(remocao.params).toContain(103);
  });

  it('restringe a consulta por período à loja do token', async () => {
    const { chamadas } = installSql();
    const { res } = fakeResponse();

    await manageValidade(request({
      action: 'consulta_periodo',
      data_inicio: '2026-11-01',
      data_fim: '2026-11-10',
    }), res);

    const consulta = chamadasCom(chamadas, 'FROM validade_products v')[0];
    expect(consulta.text).toContain('v.loja = $1');
    expect(consulta.params[0]).toBe(103);
  });
});

describe('escopo por loja — Consulta', () => {
  it('lista apenas a base da loja do token', async () => {
    const { chamadas } = installSql();
    const { res } = fakeResponse();

    await manageConsulta(request({ action: 'list' }), res);

    const listagem = chamadasCom(chamadas, 'FROM consulta_products cp')[0];
    expect(listagem.text).toContain('cp.loja = $1');
    expect(listagem.params).toContain(103);
  });

  it('substitui só a base da loja (não apaga as outras lojas)', async () => {
    const { chamadas } = installSql();
    const { res } = fakeResponse();

    await manageConsulta(request({
      action: 'replace',
      products: [{ codigo: '1', descricao: 'X', estoque: 1, preco: 2 }],
    }), res);

    const remocao = chamadasCom(chamadas, 'DELETE FROM consulta_products')[0];
    expect(remocao.text).toContain('WHERE loja =');
    expect(remocao.params).toContain(103);
  });
});

describe('escopo por loja — Inventário', () => {
  it('add: abre o lote e grava o item em UM único lote transacional, na loja do token', async () => {
    const { sql, chamadas } = installSql((text) => {
      if (text.includes('INSERT INTO shared_inventory')) {
        return [{ id: 'uuid-9', ean: '7891000315507', codigo: '123', descricao: 'LEITE', quantidade: 3, lote_numero: 37, categoria_codigo: null, secao: null }];
      }
      return responderPadrao(text);
    });
    const { res, state } = fakeResponse();

    await manageInventory(request({
      action: 'add',
      item: { ean: '7891000315507', codigo: '123', descricao: 'LEITE' },
      quantidade: 3,
    }), res);

    expect(state.status).toBe(200);
    expect(state.body).toMatchObject({ success: true, lote_numero: 37 });
    expect(state.body?.item).toMatchObject({ codigo: '123', quantidade: 3 });

    // O `add` inteiro sai em 1 chamada batch (1 HTTP no driver serverless do Neon).
    const batches = sql.mock.calls.filter(
      (c) => Array.isArray(c[0]) && c[0].length > 0 && typeof c[0][0] === 'object' && c[0][0] !== null && 'query' in (c[0][0] as object),
    );
    const addBatch = batches.filter((c) =>
      (c[0] as Array<{ query: string }>).some((s) => s.query.includes('INSERT INTO shared_inventory')));
    expect(addBatch).toHaveLength(1);
    const stmts = addBatch[0][0] as Array<{ query: string; params?: unknown[] }>;
    const lote = stmts.find((s) => s.query.includes('INSERT INTO inventory_lotes'));
    expect(lote?.query).toContain('ON CONFLICT DO NOTHING');
    expect(lote?.params).toContain(103);
    // O lote nasce em nome do usuário do token.
    expect(lote?.params).toContain('isa');
    expect(chamadasCom(chamadas, 'INSERT INTO inventory_lotes').length).toBeGreaterThan(0);
  });

  it('grava o item no lote aberto do próprio usuário (upsert soma na quantidade)', async () => {
    const { chamadas } = installSql();
    const { res, state } = fakeResponse();

    await manageInventory(request({
      action: 'add',
      item: { ean: '7891000315507', codigo: '123', descricao: 'LEITE' },
      quantidade: 3,
    }), res);

    expect(state.status).toBe(200);
    expect(state.body?.success).toBe(true);
    const item = chamadasCom(chamadas, 'INSERT INTO shared_inventory')[0];
    expect(item.text).toContain('loja');
    // O lote vem da subquery do lote aberto do próprio login.
    expect(item.text).toContain("status = 'aberto'");
    expect(item.text).toContain('ON CONFLICT (loja, codigo, lote_numero) DO UPDATE');
    expect(item.text).toContain('quantidade = shared_inventory.quantidade + EXCLUDED.quantidade');
    expect(item.params).toContain(103);
    expect(item.params).toContain('isa');
  });

  it('busca o lote aberto do próprio usuário na loja do token', async () => {
    const { chamadas } = installSql();
    const { res } = fakeResponse();

    await manageInventory(request({ action: 'list' }), res);

    const aberto = chamadasCom(chamadas, 'FROM inventory_lotes')
      .find((chamada) => chamada.text.includes("status = 'aberto'"));
    expect(aberto).toBeDefined();
    expect(aberto?.text).toContain('loja =');
    expect(aberto?.text).toContain('created_by =');
    expect(aberto?.params).toContain(103);
    expect(aberto?.params).toContain('isa');
  });

  it('list sai em UM único lote transacional (lote + itens em 1 HTTP)', async () => {
    const { sql } = installSql();
    const { res, state } = fakeResponse();

    await manageInventory(request({ action: 'list' }), res);

    expect(state.status).toBe(200);
    const batches = sql.mock.calls.filter(
      (c) => Array.isArray(c[0]) && c[0].length > 0 && typeof c[0][0] === 'object' && c[0][0] !== null && 'query' in (c[0][0] as object),
    );
    const listBatch = batches.filter((c) =>
      (c[0] as Array<{ query: string; params?: unknown[] }>).some((s) => s.query.includes('FROM shared_inventory')));
    expect(listBatch).toHaveLength(1);
    const stmts = listBatch[0][0] as Array<{ query: string; params?: unknown[] }>;
    expect(stmts).toHaveLength(2);
    expect(stmts[0].query).toContain('FROM inventory_lotes');
    expect(stmts[0].params).toContain(103);
    expect(stmts[0].params).toContain('isa');
    expect(stmts[1].params).toContain(103);
    expect(stmts[1].params).toContain('isa');
  });

  it('limpa apenas os itens do lote do próprio usuário', async () => {
    const { chamadas } = installSql();
    const { res } = fakeResponse();

    await manageInventory(request({ action: 'clear' }), res);

    const remocao = chamadasCom(chamadas, 'DELETE FROM shared_inventory')[0];
    expect(remocao.text).toContain('loja =');
    expect(remocao.params).toContain(103);
    expect(remocao.params).toContain(29);
  });

  it('não abre lote de outro usuário ao listar', async () => {
    const { chamadas } = installSql();
    const { res } = fakeResponse();

    await manageInventory(request({ action: 'list' }), res);

    // A listagem só consulta o lote do próprio login — nenhum INSERT.
    expect(chamadasCom(chamadas, 'INSERT INTO inventory_lotes')).toHaveLength(0);
  });

  it('descarta o lote aberto que ficou vazio ao listar', async () => {
    const { chamadas } = installSql((text) => {
      if (text.includes('DELETE FROM inventory_lotes')) return [{ numero: 29 }];
      return responderPadrao(text);
    });
    const { res, state } = fakeResponse();

    await manageInventory(request({ action: 'list' }), res);

    // Lote vazio não pode ser finalizado nem suspenso: é descartado para o
    // número e o nome não ficarem presos no cabeçalho do Inventário.
    const descarte = chamadasCom(chamadas, 'DELETE FROM inventory_lotes')[0];
    expect(descarte).toBeDefined();
    expect(descarte.text).toContain("status = 'aberto'");
    expect(descarte.text).toContain('NOT EXISTS');
    expect(descarte.params).toContain(103);
    expect(descarte.params).toContain(29);
    expect(state.body).toMatchObject({ items: [], lote_numero: null, lote_nome: null });
  });

  it('mantém o lote aberto que ainda tem itens ao listar', async () => {
    const { chamadas } = installSql((text) => {
      if (text.includes('FROM shared_inventory')) return [{ id: 1 }];
      return responderPadrao(text);
    });
    const { res, state } = fakeResponse();

    await manageInventory(request({ action: 'list' }), res);

    expect(chamadasCom(chamadas, 'DELETE FROM inventory_lotes')).toHaveLength(0);
    expect(state.body).toMatchObject({ lote_numero: 29 });
  });

  it('descarta o lote vazio depois de limpar o inventário', async () => {
    const { chamadas } = installSql((text) => {
      if (text.includes('DELETE FROM inventory_lotes')) return [{ numero: 29 }];
      return responderPadrao(text);
    });
    const { res, state } = fakeResponse();

    await manageInventory(request({ action: 'clear' }), res);

    const descarte = chamadasCom(chamadas, 'DELETE FROM inventory_lotes')[0];
    expect(descarte).toBeDefined();
    expect(descarte.params).toContain(103);
    expect(descarte.params).toContain(29);
    expect(state.body).toMatchObject({ success: true, lote_aberto: null });
  });

  it('descarta o lote vazio ao remover o último item', async () => {
    const { chamadas } = installSql((text) => {
      if (text.includes('DELETE FROM inventory_lotes')) return [{ numero: 29 }];
      return responderPadrao(text);
    });
    const { res, state } = fakeResponse();

    await manageInventory(request({ action: 'remove', codigo: '123' }), res);

    const descarte = chamadasCom(chamadas, 'DELETE FROM inventory_lotes')[0];
    expect(descarte).toBeDefined();
    expect(descarte.params).toContain(103);
    expect(descarte.params).toContain(29);
    expect(state.body).toMatchObject({ success: true, lote_aberto: null });
  });

  it('suspender um lote vazio descarta o lote em vez de dar erro', async () => {
    const { chamadas } = installSql((text) => {
      if (text.includes('DELETE FROM inventory_lotes')) return [{ numero: 29 }];
      return responderPadrao(text);
    });
    const { res, state } = fakeResponse();

    await manageInventory(request({ action: 'suspend' }), res);

    expect(chamadasCom(chamadas, 'DELETE FROM inventory_lotes')).toHaveLength(1);
    expect(state.status).toBe(200);
    expect(state.body).toMatchObject({ success: true, suspended: null });
  });
});

describe('escopo por loja — Metas', () => {
  it('salva a meta na loja do token (conflito por loja)', async () => {
    const { chamadas } = installSql();
    const { res } = fakeResponse();

    await manageMetas(request({
      action: 'save_meta',
      ano: 2026,
      mes: 11,
      items: [{ dia: 1, meta: 100 }],
    }), res);

    const insert = chamadasCom(chamadas, 'INSERT INTO metas_mensais')[0];
    expect(insert.text).toContain('loja');
    expect(insert.text).toContain('ON CONFLICT (loja, ano, mes, dia)');
    expect(insert.params).toContain(103);
  });

  it('lê as metas da loja do token', async () => {
    const { chamadas } = installSql();
    const { res } = fakeResponse();

    await manageMetas(request({ action: 'get', ano: 2026, mes: 11 }), res);

    const leitura = chamadasCom(chamadas, 'FROM metas_mensais')[0];
    expect(leitura.text).toContain('loja =');
    expect(leitura.params).toContain(103);
  });
});

describe('escopo por loja — Rebaixa', () => {
  it('lista o rascunho da loja do token', async () => {
    const { chamadas } = installSql();
    const { res } = fakeResponse();

    await manageRebaixa(request({ action: 'list' }), res);

    const listagem = chamadasCom(chamadas, 'FROM public.rebaixa_products r')[0];
    expect(listagem.text).toContain('r.loja = $1');
    expect(listagem.params).toContain(103);
  });

  it('limpa só o rascunho da loja', async () => {
    const { chamadas } = installSql();
    const { res } = fakeResponse();

    await manageRebaixa(request({ action: 'clear' }), res);

    const remocao = chamadasCom(chamadas, 'DELETE FROM public.rebaixa_products')[0];
    expect(remocao.text).toContain("status = 'rascunho'");
    expect(remocao.text).toContain('loja = $1');
    expect(remocao.params).toContain(103);
  });

  it('grava a loja no item adicionado', async () => {
    const { chamadas } = installSql();
    const { res } = fakeResponse();

    await manageRebaixa(request({
      action: 'add',
      item: {
        ean: '7891000315507',
        codigo: '123',
        descricao: 'LEITE',
        tipo: 'UN',
        validade: '2026-12-31T00:00:00.000Z',
        quantidade: 2,
      },
    }), res);

    const insert = chamadasCom(chamadas, 'INSERT INTO public.rebaixa_products')[0];
    expect(insert.text).toContain('loja');
    expect(insert.params).toContain(103);
  });
});

describe('escopo por usuário — Rebaixa', () => {
  it('lista o rascunho só do próprio login', async () => {
    authenticateMock.mockReturnValue({ sub: 'luana', role: 'encarregado', loja: 103, exp: 9999999999 });
    const { chamadas } = installSql();
    const { res } = fakeResponse();

    await manageRebaixa(request({ action: 'list' }), res);

    const listagem = chamadasCom(chamadas, 'FROM public.rebaixa_products r')[0];
    expect(listagem.text).toContain('r.created_by = $2');
    expect(listagem.params).toContain('luana');
  });

  it('limpa só o rascunho do próprio login', async () => {
    authenticateMock.mockReturnValue({ sub: 'luana', role: 'encarregado', loja: 103, exp: 9999999999 });
    const { chamadas } = installSql();
    const { res } = fakeResponse();

    await manageRebaixa(request({ action: 'clear' }), res);

    const remocao = chamadasCom(chamadas, 'DELETE FROM public.rebaixa_products')[0];
    expect(remocao.text).toContain('created_by = $2');
    expect(remocao.params).toContain('luana');
  });

  it('remove só item do próprio login', async () => {
    authenticateMock.mockReturnValue({ sub: 'luana', role: 'encarregado', loja: 103, exp: 9999999999 });
    const { chamadas } = installSql();
    const { res } = fakeResponse();

    await manageRebaixa(request({
      action: 'remove',
      id: '11111111-1111-1111-1111-111111111111',
    }), res);

    const remocao = chamadasCom(chamadas, 'DELETE FROM public.rebaixa_products')[0];
    expect(remocao.text).toContain('created_by = $3');
    expect(remocao.params).toContain('luana');
  });

  it('marca como enviado só o lote do próprio login', async () => {
    authenticateMock.mockReturnValue({ sub: 'luana', role: 'encarregado', loja: 103, exp: 9999999999 });
    const { chamadas } = installSql();
    const { res } = fakeResponse();

    await manageRebaixa(request({
      action: 'mark_sent',
      ids: ['11111111-1111-1111-1111-111111111111'],
      to: 'comercial@empresa.com',
    }), res);

    const envio = chamadasCom(chamadas, 'UPDATE public.rebaixa_products')[0];
    expect(envio.text).toContain('created_by = $5');
    expect(envio.params).toContain('luana');
  });

  it('limita o histórico do encarregado aos lotes dele', async () => {
    authenticateMock.mockReturnValue({ sub: 'luana', role: 'encarregado', loja: 103, exp: 9999999999 });
    const { chamadas } = installSql();
    const { res } = fakeResponse();

    await manageRebaixa(request({ action: 'history' }), res);

    const historico = chamadasCom(chamadas, 'GROUP BY batch_id')[0];
    expect(historico.text).toContain('created_by = $2');
    expect(historico.params).toContain('luana');
  });

  it('deixa o admin supervisionar o histórico da loja toda', async () => {
    const { chamadas } = installSql();
    const { res } = fakeResponse();

    await manageRebaixa(request({ action: 'history' }), res);

    const historico = chamadasCom(chamadas, 'GROUP BY batch_id')[0];
    expect(historico.text).not.toContain('created_by = $2');
    expect(historico.params).toContain(103);
  });
});

describe('escopo por loja — Arrastão', () => {
  it('inicia a sessão na loja do token', async () => {
    const { chamadas } = installSql((text) => {
      if (text.includes('INSERT INTO arrastao_sessions')) return [{ id: 'sessao-1', loja: 103 }];
      return responderPadrao(text);
    });
    const { res } = fakeResponse();

    await manageArrastao(request({ action: 'start', corredor: 'A' }), res);

    const insert = chamadasCom(chamadas, 'INSERT INTO arrastao_sessions')[0];
    expect(insert.text).toContain('loja');
    expect(insert.params).toContain(103);
  });

  it('leva os itens para a Validade da loja da sessão', async () => {
    const { chamadas } = installSql((text) => {
      if (text.includes('SELECT started_by, status FROM arrastao_sessions')) {
        return [{ started_by: 'isa', status: 'active' }];
      }
      if (text.includes('SELECT loja FROM arrastao_sessions')) {
        return [{ loja: 92 }];
      }
      return responderPadrao(text);
    });
    const { res } = fakeResponse();

    await manageArrastao(request({ action: 'finalize', session_id: 'sessao-1' }), res);

    const transferencia = chamadasCom(chamadas, 'INSERT INTO validade_products')[0];
    expect(transferencia.text).toContain('loja');
    expect(transferencia.params).toContain(92);
  });
});

describe('escopo por loja — Usuários', () => {
  it('lista apenas os acessos da loja do token', async () => {
    const { chamadas } = installSql();
    const { res, state } = fakeResponse();

    await manageUsers(request({ action: 'list' }), res);

    expect(state.status).toBe(200);
    const listagem = chamadasCom(chamadas, 'FROM app_users')[0];
    expect(listagem.text).toContain('WHERE loja =');
    expect(listagem.params).toContain(103);
  });

  it('cadastra o usuário na loja informada (validada)', async () => {
    const { chamadas } = installSql((text) => {
      if (text.includes('FROM public.lojas WHERE codigo')) return [{ ok: 1 }];
      return responderPadrao(text);
    });
    const { res } = fakeResponse();

    await manageUsers(request({
      action: 'add',
      newUser: { username: 'novo', password: 'senha123', role: 'user', loja: 92 },
    }), res);

    const insert = chamadasCom(chamadas, 'INSERT INTO app_users')[0];
    expect(insert.text).toContain('loja');
    expect(insert.params).toContain(92);
  });

  it('troca a loja re-assinando o token no cookie HttpOnly (admin)', async () => {
    installSql((text) => {
      if (text.includes('FROM public.lojas WHERE codigo')) return [{ ok: 1 }];
      return responderPadrao(text);
    });
    const { res, state } = fakeResponse();

    await manageUsers(request({ action: 'switch_loja', newUser: { loja: 88 } }), res);

    expect(state.status).toBe(200);
    // O `auth/me` lê o cookie depois do reload: ele precisa trazer a nova loja.
    const cookie = String(state.headers['set-cookie']);
    expect(cookie).toContain('estoque_pro_token=');
    expect(cookie).toContain('HttpOnly');
    const token = cookie.split('estoque_pro_token=')[1].split(';')[0];
    const payload = JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
    expect(Number(payload.loja)).toBe(88);
    expect(payload.sub).toBe('isa');
    expect(state.body?.user).toMatchObject({ loja: 88 });
    expect(state.body?.token).toBeUndefined();
  });

  it('recusa trocar para uma loja inexistente', async () => {
    installSql(responderPadrao);
    const { res, state } = fakeResponse();

    await manageUsers(request({ action: 'switch_loja', newUser: { loja: 999 } }), res);

    expect(state.status).toBe(400);
    expect(state.body?.token).toBeUndefined();
  });

  it('lista as lojas para qualquer usuário logado', async () => {
    authenticateMock.mockReturnValue({ sub: 'comprador', role: 'user', loja: 103, exp: 9999999999 });
    const { chamadas } = installSql((text) => {
      if (text.includes('FROM public.lojas') && text.includes('ORDER BY codigo')) {
        return [{ codigo: 103, nome: 'Loja 103', ativo: true }];
      }
      return responderPadrao(text);
    });
    const { res, state } = fakeResponse();

    await manageUsers(request({ action: 'list_lojas' }), res);

    expect(state.status).toBe(200);
    expect(state.body?.lojas).toHaveLength(1);
    expect(chamadasCom(chamadas, 'FROM public.lojas').length).toBeGreaterThan(0);
  });
});

describe('escopo por loja — E-mails', () => {
  it('lista os destinatários da loja do token', async () => {
    const { chamadas } = installSql();
    const { res } = fakeResponse();

    await manageEmails(request({ action: 'list' }), res);

    const listagem = chamadasCom(chamadas, 'FROM public.email_padrao')[0];
    expect(listagem.text).toContain('loja = $1');
    expect(listagem.params).toContain(103);
  });

  it('lê o assunto/mensagem padrão da loja', async () => {
    const { chamadas } = installSql();
    const { res } = fakeResponse();

    await manageEmails(request({ action: 'list' }), res);

    const config = chamadasCom(chamadas, 'FROM public.email_config')[0];
    expect(config.text).toContain('loja =');
    expect(config.params).toContain(103);
  });
});
