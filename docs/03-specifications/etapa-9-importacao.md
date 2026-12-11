# Etapa 9 — Importação

## Objetivo
Receber um container a partir da planilha que chega com ele: conferir os produtos, cadastrar os que faltam e dar entrada no estoque.

## Por que esta etapa existe
Um container traz dezenas de produtos e milhares de unidades. Lançar cada entrada à mão é lento e sujeito a erro, e a planilha do fornecedor já tem código, produto e quantidade.

## O que será construído
Tela `/importacao` com três passos:

1. **Enviar a planilha** (`.xlsx` ou `.csv`). A tela lê o arquivo no navegador, deixa escolher a aba e sugere as colunas de código, produto e quantidade (dá para trocar). As outras colunas (preços, impostos, frete) não são usadas.
2. **Conferir e corrigir.** O backend confere cada código no catálogo e devolve uma lista: *já no catálogo*, *será criado* (com a categoria e a família onde vai entrar) ou *com problema*. Antes da entrada, a pessoa pode, em cada produto:
   - **Editar** código, nome, quantidade, família e marca. Ao salvar, o produto é conferido de novo (um código trocado pode passar a ser um produto que já existe, e um produto sem nome deixa de ter problema quando ganha nome).
   - **Tirar da entrada**, e voltar depois, se quiser.

   Em produto que já existe, mudar nome, família ou marca **atualiza o cadastro no catálogo** quando a entrada é confirmada. A lista avisa o que vai mudar.
3. **Confirmar a entrada.** A pessoa escolhe o local de destino e a referência do recebimento (sugerida pelo número do container, quando a aba traz). O backend cria os produtos novos e lança uma entrada por código.

### Modelo da planilha

| Coluna | Uso | Regra |
|---|---|---|
| Código | Referência da variante ([[decisions#ADR-07\|ADR-07]]) | Obrigatório. Linhas cujo código não tem número, ou tem espaço ou dois-pontos, são rodapé e são ignoradas. `51064.0` vira `51064`. |
| Produto | Nome da variante nova | Obrigatório só para produto que não existe. Produto que já existe mostra o nome do catálogo, que só muda se a pessoa editar. |
| Quantidade | Unidades que chegaram | Número inteiro maior que zero. |

- O mesmo código em mais de uma linha tem as quantidades somadas, com aviso.
- Produto novo é classificado pela descrição, com as mesmas regras do catálogo real (`backend/src/servidor/classificacao.ts`): categoria, família, marca e atributos. O que não casa com nenhuma regra entra em *Diversos* para revisão no catálogo. Categoria ou família que não existe é criada.
- Produto desativado no catálogo é um problema: precisa ser ativado antes.
- Linhas com problema ficam de fora; o restante entra.
- Produto novo pode ir para uma família que já existe (escolhida na edição) ou para a família sugerida, que é criada se faltar.

### Não lançar o mesmo recebimento duas vezes

Cada entrada leva a justificativa `Importação: <referência>`. Confirmar de novo com a mesma referência só lança os códigos que ainda não têm essa entrada. Assim, se parte do recebimento falhar, basta corrigir e confirmar outra vez.

## Requisitos atendidos
RF-27.

## Tarefas

### Backend

- [x] **T9.1** Definir o modelo da planilha: código, produto e quantidade (acima)  
  Responsável: Claude Code
- [x] **T9.3** Gravação (`gravarImportacao`): cria categorias, famílias e variantes que faltam e lança as entradas com `registrarMovimentacao`  
  Responsável: Claude Code
- [x] **T9.4** Confirmar a mesma referência duas vezes não duplica entrada nem produto  
  Responsável: Claude Code

### Front-end

- [x] **T9.2** Tela de envio com escolha de aba e colunas, lista conferida com edição de cada produto e confirmação  
  Responsável: Claude Code

## Pronto quando (Definition of Done)

- [ ] A planilha real de um container é recebida sem erro no banco de desenvolvimento
- [x] Linhas com código repetido, quantidade vazia ou produto novo sem nome são apontadas antes de gravar
- [ ] Confirmar duas vezes com a mesma referência não muda o saldo na segunda vez (com banco real)
- [x] Lint e verificação de tipos sem erros
- [x] Documentação atualizada no mesmo pull request

## Ligações
[[roteiro]] · [[PRD]] · [[domain-model]] · [[banco-de-dados]] · [[backend]]
