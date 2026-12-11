"use client";

import { useState, type FormEvent } from "react";
import type { ItemDaImportacao } from "@estoque/backend/tipos";
import { Alerta } from "@/components/ui/alerta";
import { Botao } from "@/components/ui/botao";
import { Campo } from "@/components/ui/campo";
import { Selecao } from "@/components/ui/selecao";

export interface OpcaoDeFamilia {
  id: string;
  rotulo: string;
}

/** O que a pessoa deixou no formulário. `familia_id` vazio = família sugerida (produto novo). */
export interface EdicaoDoItem {
  codigo: string;
  nome: string;
  quantidade: number;
  familia_id: string;
  marca: string;
}

interface EditorDeItemProps {
  item: ItemDaImportacao;
  familias: OpcaoDeFamilia[];
  /** Devolve a mensagem de erro, ou nulo quando deu certo. */
  onSalvar: (edicao: EdicaoDoItem) => Promise<string | null>;
  onCancelar: () => void;
}

/** Formulário para corrigir um produto da planilha antes da entrada. */
export function EditorDeItem({ item, familias, onSalvar, onCancelar }: EditorDeItemProps) {
  const [codigo, setCodigo] = useState(item.codigo);
  const [nome, setNome] = useState(item.nome);
  const [quantidade, setQuantidade] = useState(String(item.quantidade || ""));
  const [familiaId, setFamiliaId] = useState(item.familia_id ?? "");
  const [marca, setMarca] = useState(item.marca ?? "");
  const [erro, setErro] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);

  const sugestaoNova = !item.familia_id && item.familia;

  async function salvar(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    const numero = Number(quantidade);
    if (!codigo.trim()) {
      setErro("Informe o código.");
      return;
    }
    if (!Number.isInteger(numero) || numero <= 0) {
      setErro("A quantidade precisa ser um número inteiro maior que zero.");
      return;
    }
    setErro(null);
    setSalvando(true);
    const falha = await onSalvar({
      codigo: codigo.trim(),
      nome: nome.trim(),
      quantidade: numero,
      familia_id: familiaId,
      marca: marca.trim(),
    });
    setSalvando(false);
    if (falha) setErro(falha);
  }

  return (
    <form onSubmit={salvar} className="mt-3 space-y-3 rounded-md border border-marca-200 bg-marca-50/40 p-3">
      {erro && <Alerta tom="erro">{erro}</Alerta>}
      <div className="grid gap-3 sm:grid-cols-[10rem_minmax(0,1fr)_8rem]">
        <Campo rotulo="Código" value={codigo} onChange={(e) => setCodigo(e.target.value)} required />
        <Campo
          rotulo="Nome do produto"
          value={nome}
          maxLength={200}
          onChange={(e) => setNome(e.target.value)}
          placeholder="Ex.: CORDAO VD 100L FTRANS 5W"
        />
        <Campo
          rotulo="Quantidade"
          type="number"
          min={1}
          step={1}
          value={quantidade}
          onChange={(e) => setQuantidade(e.target.value)}
          required
        />
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Selecao
          rotulo="Família"
          value={familiaId}
          onChange={(e) => setFamiliaId(e.target.value)}
          dica={item.catalogo ? undefined : "Produto novo: escolha onde ele entra no catálogo."}
        >
          {sugestaoNova && (
            <option value="">
              Criar “{item.familia}” em {item.categoria} (sugerida)
            </option>
          )}
          {!item.familia_id && !item.familia && <option value="">Sugerir pelo nome</option>}
          {familias.map((familia) => (
            <option key={familia.id} value={familia.id}>
              {familia.rotulo}
            </option>
          ))}
        </Selecao>
        <Campo
          rotulo="Marca"
          value={marca}
          maxLength={60}
          onChange={(e) => setMarca(e.target.value)}
          placeholder="Opcional"
        />
      </div>
      {item.catalogo && (
        <p className="text-xs text-slate-500">
          Este produto já existe: mudar nome, família ou marca atualiza o cadastro dele no catálogo
          quando a entrada for confirmada.
        </p>
      )}
      <div className="flex flex-wrap justify-end gap-2">
        <Botao type="button" variante="fantasma" tamanho="sm" onClick={onCancelar}>
          Cancelar
        </Botao>
        <Botao type="submit" tamanho="sm" carregando={salvando}>
          Salvar e conferir
        </Botao>
      </div>
    </form>
  );
}
