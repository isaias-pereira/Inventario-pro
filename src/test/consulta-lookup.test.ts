/**
 * Lookup da Consulta por múltiplos identificadores.
 *
 * A base de consulta é chaveada por `consulta_products.codigo` (texto), que
 * pode ser o EAN/alias do produto — não necessariamente o código mestre.
 * Caso real (loja 103): a base tem `codigo='123'` e o catálogo tem
 * `produto.codigo='678317'` com `produto.ean='123'`; consultar pelo código
 * mestre precisa achar o item da base pelo EAN para mostrar estoque/preço.
 */
import { describe, expect, it } from 'vitest';
import { findConsultaProduct, identificadoresDoProduto, normalizeConsultaCode } from '../lib/consulta';

const BASE = [
  { codigo: '123', descricao: 'TESTE VIA EAN', estoque: 5, preco: 5.99 },
  { codigo: '678317', descricao: 'OUTRO PRODUTO', estoque: 2, preco: 1.5 },
];

describe('findConsultaProduct', () => {
  it('acha pelo código exato', () => {
    expect(findConsultaProduct(BASE, ['678317'])?.descricao).toBe('OUTRO PRODUTO');
  });

  it('acha pelo EAN usado como chave da base (código mestre não está na base)', () => {
    // Consultou '678317' (código mestre); a base só tem a chave '123' (o EAN).
    const hit = findConsultaProduct(BASE, ['678317', '123']);
    expect(hit?.codigo).toBe('123');
    expect(hit?.estoque).toBe(5);
  });

  it('aceita números e faz trim nos identificadores', () => {
    expect(findConsultaProduct(BASE, [123])?.codigo).toBe('123');
    expect(findConsultaProduct(BASE, ['  678317  '])?.codigo).toBe('678317');
  });

  it('devolve undefined quando nenhum identificador casa', () => {
    expect(findConsultaProduct(BASE, ['999'])).toBeUndefined();
  });

  it('ignora identificadores vazios e lista vazia', () => {
    expect(findConsultaProduct(BASE, [])).toBeUndefined();
    expect(findConsultaProduct(BASE, ['', null, undefined])).toBeUndefined();
  });
});

describe('identificadoresDoProduto', () => {
  it('deduplica e remove vazios, na ordem: lido, código, ean, aliases', () => {
    expect(identificadoresDoProduto({
      lido: '111',
      codigo: '678317',
      ean: '123',
      codigos: ['678317', '999'],
      eans: ['123', '555'],
    })).toEqual(['111', '678317', '123', '999', '555']);
  });

  it('funciona sem aliases', () => {
    expect(identificadoresDoProduto({ lido: '111', codigo: '111' })).toEqual(['111']);
  });
});

describe('normalizeConsultaCode', () => {
  it('converte para texto e remove espaços', () => {
    expect(normalizeConsultaCode(123)).toBe('123');
    expect(normalizeConsultaCode(' 789 ')).toBe('789');
    expect(normalizeConsultaCode(null)).toBe('');
  });
});
