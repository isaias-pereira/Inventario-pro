/**
 * @vitest-environment jsdom
 *
 * Depois do "Contar", o `addOrUpdateInventoryItem` usa o item que o servidor
 * devolve (já gravado, com a quantidade total) para atualizar a tela na hora —
 * sem chamar `list` de novo. Cada query do Neon é 1 HTTP, então cada "Contar"
 * passou de 2 Functions + ~6 round trips para 1 Function + 1 batch.
 * Em erro, cai no fallback: sincroniza a lista inteira.
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { DataProvider, useData } from '../contexts/DataContext';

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

function chamadasList() {
  return invokeFunction.mock.calls.filter(
    ([fn, options]: [string, InvokeOptions]) => fn === 'manage-inventory' && options?.body?.action === 'list',
  ).length;
}

function mockApi(addResult: () => unknown) {
  invokeFunction.mockImplementation(async (fn: string, options?: InvokeOptions) => {
    const body = options?.body ?? {};
    if (fn === 'manage-inventory' && body.action === 'add') return addResult();
    if (fn === 'manage-inventory' && body.action === 'list') return { data: { items: [], lote_numero: null }, error: null };
    if (fn === 'manage-consulta') return { data: { items: [] }, error: null };
    if (fn === 'auth') return { data: { user: { role: 'admin' } }, error: null };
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
  await waitFor(() => expect(chamadasList()).toBe(1)); // list inicial do mount
}

beforeEach(() => {
  cleanup();
  ctx = null;
  invokeFunction.mockReset();
});

afterEach(() => {
  cleanup();
});

it('sucesso: atualiza o item local com a resposta do servidor e NÃO chama list de novo', async () => {
  mockApi(() => ({
    data: {
      success: true,
      lote_numero: 7,
      item: { id: 'uuid-1', ean: '7891000315507', codigo: '123', descricao: 'LEITE', quantidade: 3, categoria_codigo: null, secao: 'Bebidas' },
    },
    error: null,
  }));
  await montar();

  await act(async () => {
    await ctx!.addOrUpdateInventoryItem({ ean: '7891000315507', codigo: '123', descricao: 'LEITE' }, 3, 'isa');
  });

  expect(ctx!.inventoryItems).toHaveLength(1);
  expect(ctx!.inventoryItems[0]).toMatchObject({ codigo: '123', quantidade: 3, secao: 'Bebidas' });
  expect(ctx!.currentLote).toBe(7);
  expect(chamadasList()).toBe(1); // só a list inicial — nenhuma depois do add
});

it('sucesso em item existente: soma a quantidade localmente sem list extra', async () => {
  mockApi(() => ({
    data: {
      success: true,
      lote_numero: 7,
      item: { id: 'uuid-1', ean: '7891000315507', codigo: '123', descricao: 'LEITE', quantidade: 5, categoria_codigo: null, secao: 'Bebidas' },
    },
    error: null,
  }));
  await montar();

  await act(async () => {
    await ctx!.addOrUpdateInventoryItem({ ean: '7891000315507', codigo: '123', descricao: 'LEITE' }, 3, 'isa');
  });
  await act(async () => {
    await ctx!.addOrUpdateInventoryItem({ ean: '7891000315507', codigo: '123', descricao: 'LEITE' }, 2, 'isa');
  });

  expect(ctx!.inventoryItems).toHaveLength(1);
  expect(ctx!.inventoryItems[0].quantidade).toBe(5); // 3 + 2 conforme o servidor
  expect(chamadasList()).toBe(1);
});

it('erro no add: cai no fallback e sincroniza com list', async () => {
  mockApi(() => ({ data: null, error: { name: 'FunctionsHttpError', message: 'Falha na requisição (500)' } }));
  await montar();

  await act(async () => {
    await ctx!.addOrUpdateInventoryItem({ ean: '7891000315507', codigo: '123', descricao: 'LEITE' }, 3, 'isa');
  });

  expect(ctx!.inventoryItems).toHaveLength(0);
  expect(chamadasList()).toBe(2); // list inicial + fallback depois do erro
});
