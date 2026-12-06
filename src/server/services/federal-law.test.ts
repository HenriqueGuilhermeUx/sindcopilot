import { describe, expect, it } from "vitest";
import corpus from "../data/federal-statutes.json";
import { findFederalSources, joinLegalSources, legalContext, legalSourcesMarkdown } from "./federal-law";

describe("biblioteca federal compartilhada", () => {
  it("preserva a cobertura da versão compilada e o artigo eletrônico acrescido", () => {
    expect(corpus.laws.map(l => l.articles.length)).toEqual([29, 86, 91]);
    expect(corpus.laws[0].articles.map(a => a.article)).toContain("1.354-A");
    expect(corpus.laws[2].articles.find(a => a.article === "4")?.text).toContain("54-A");
    expect(corpus.laws.every(l => l.sha256.length === 64)).toBe(true);
  });
  it.each([
    ["O que prevê o art. 1.348 do Código Civil?", "1.348", "Código Civil"],
    ["O que exige o art. 32 da Lei 4.591/64?", "32", "Lei 4.591"],
    ["Art. 23 da Lei do Inquilinato", "23", "Lei 8.245"],
    ["Leia o artigo 22 da Lei 8.245/1991", "22", "Lei 8.245"],
    ["Qual é a regra do art. 1.354-A?", "1.354-A", "Código Civil"],
  ])("recupera dispositivo com fonte verificável: %s", (q, article, title) => {
    const [source] = findFederalSources(q);
    expect(source).toMatchObject({ kind:"federal", article });
    expect(source.title).toContain(title);
    expect(source.url).toMatch(/^https:\/\/www2\.camara\.leg\.br\//);
  });
  it("busca por assunto sem condomínio e não injeta lei em perguntas operacionais genéricas", () => {
    expect(findFederalSources("Qual a diferença entre despesas ordinárias e extraordinárias na Lei do Inquilinato?").slice(0,3).map(s=>s.article)).toEqual(expect.arrayContaining(["22","23"]));
    expect(findFederalSources("Há ocorrências urgentes neste condomínio?")).toEqual([]);
    expect(findFederalSources("Quais despesas ainda precisam de aprovação?")).toEqual([]);
  });
  it("combina fontes com IDs únicos sem misturar as duas categorias", async () => {
    const sources = await joinLegalSources("O que prevê o art. 1.348 do Código Civil?", async () => [
      { source:1,documentId:1,title:"Convenção [do prédio]",pageNumber:2,content:"Regra da assembleia",similarity:.7 },
    ]);
    expect(sources[0]).toMatchObject({ source:1, documentId:1 });
    expect(sources[1]).toMatchObject({ source:2,kind:"federal",article:"1.348" });
    expect(legalContext(sources)).toContain("DOCUMENTOS INTERNOS DO CONDOMÍNIO");
    const output = legalSourcesMarkdown(sources);
    expect(output).toContain("(https://www2.camara.leg.br/");
    expect(output).toContain("Fonte 1: Convenção  do prédio  (p. 2)");
  });
});
