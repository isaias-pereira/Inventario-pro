/**
 * @vitest-environment jsdom
 *
 * `saveProducts` (Base de Dados → importação da planilha de consulta) só pode
 * confirmar sucesso depois que o `replace` do servidor responder OK — sem
 * atualizar a tela com dado otimista quando a gravação falha.
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { DataProvider, useData, type Product } from '../contexts/DataContext';

const { invokeFunction } = vi.hoisted(() => ({ invokeFunction: vi.fn() }));

vi.mock('@/lib/api', () => ({
  invokeFunction,
  parseJwtPayload: () => null,
}));

interface InvokeOptions {
  body?: Record<string, unknown>;
}

let ctx: ReturnType<typeof useData> | null = null;

function Consumer() {
  ctx = useData();
  return null;
}

const ITEM: Product = { codigo: '123', descricao: 'PRODUTO', estoque: 5, preco: 5.99 };

function mockBase(replace: (body: Record<string, unknown>) => unknown) {
  invokeFunction.mockImplementation(async (fn: string, options?: InvokeOptions) => {
    const body = options?.body ?? {};
    if (fn === 'manage-consulta' && body.action === 'replace') return replace(body);
    if (fn === 'manage-consulta') return { data: { items: [] }, error: null };
    if (fn === 'auth') return { data: { user: { role: 'user' } }, error: null };
    return { data: {}, error: null };
  });
}

async function montar() {
  render(
    <DataProvider>
      <Consumer />
    </DataProvider>,
  );
  await waitFor(() => expect(ctx).not.toBeNull());
}

beforeEach(() => {
  cleanup();
  ctx = null;
  invokeFunction.mockReset();
});

afterEach(() => {
  cleanup();
});

it('grava no servidor e só então atualiza a base local (sucesso)', async () => {
  mockBase(() => ({ data: { success: true, count: 1 }, error: null }));
  await montar();

  let resultado: { ok: boolean; error?: string } | undefined;
  await act(async () => {
    resultado = await ctx!.saveProducts([ITEM]);
  });

  expect(resultado).toEqual({ ok: true });
  expect(ctx!.products).toHaveLength(1);
  expect(ctx!.products[0].codigo).toBe('123');

  const replaceCall = invokeFunction.mock.calls.find(
    ([fn, options]: [string, InvokeOptions]) => fn === 'manage-consulta' && options?.body?.action === 'replace',
  );
  expect((replaceCall?.[1]?.body?.products as Product[])).toHaveLength(1);
});

it('em erro de rede não confirma e não muda a base local', async () => {
  mockBase(() => ({ data: null, error: { name: 'FunctionsHttpError', message: 'Falha na requisição (500)' } }));
  await montar();

  let resultado: { ok: boolean; error?: string } | undefined;
  await act(async () => {
    resultado = await ctx!.saveProducts([ITEM]);
  });

  expect(resultado?.ok).toBe(false);
  expect(resultado?.error).toContain('Falha na requisição (500)');
  expect(ctx!.products).toHaveLength(0); // sem dado otimista
});

it('em erro no corpo da resposta (200 com error) também não confirma', async () => {
  mockBase(() => ({ data: { error: 'Informe no máximo 5000 produtos' }, error: null }));
  await montar();

  let resultado: { ok: boolean; error?: string } | undefined;
  await act(async () => {
    resultado = await ctx!.saveProducts([ITEM]);
  });

  expect(resultado?.ok).toBe(false);
  expect(resultado?.error).toBe('Informe no máximo 5000 produtos');
  expect(ctx!.products).toHaveLength(0);
});
