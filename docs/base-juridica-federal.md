# Biblioteca jurídica federal do SindCopilot
A base é pública, compartilhada e versionada no código. Usa a compilação oficial da Câmara dos Deputados, com URL por norma e índice por artigo. A fonte do conteúdo não é a memória do modelo. Nenhuma migração, dado de cliente ou gravação de texto legal em documentos de condomínio é necessária.

- Código Civil: arts. 1.331–1.358, incluindo o 1.354-A.
- Lei 4.591/1964: arts. 1–70, incluindo dispositivos acrescidos.
- Lei 8.245/1991: arts. 1–90, incluindo o 54-A.

As fontes federais são identificadas separadamente da convenção, do regimento e dos demais documentos do condomínio selecionado. O contexto interno mantém o escopo por titular e condomínio. Sugestões de vínculo de cláusulas continuam usando apenas documentos internos. Minutas requerem revisão humana; não use a Lei 4.591/1964 automaticamente no lugar do Código Civil nem trate textos vetados ou revogados como regras vigentes. A base não inclui jurisprudência ou normas locais.

## Atualização editorial
Baixe as compilações oficiais indicadas no repositório como `cc.camara`, `4591.camara` e `8245.camara`. Execute `python scripts/import-federal-statutes.py CAMINHO_DOS_HTMLS` a partir da raiz (requer lxml). Ajuste a data da coleta no script, revise o diff artigo por artigo, verifique vigência e rode os testes antes de publicar. O snapshot guarda o SHA-256 de cada HTML. Para validar no app, consulte o art. 23 da Lei do Inquilinato sem selecionar condomínio; depois selecione um condomínio com convenção de teste e pergunte sobre assembleia. A resposta deve listar legislação e documentos internos separadamente.
