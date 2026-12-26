# Repertório

Site para guardar músicas em PDF, montar repertórios e gerar um PDF único.
Roda todo no navegador: não tem servidor nem build.

- **Este repositório**: o site, publicado no GitHub Pages.
- **Repositório de PDFs** (privado, separado): `musicas/*.pdf` e `repertorios/*.json`.

## Publicar

1. Suba este código para um repositório público.
2. Em Settings > Pages, escolha "Deploy from a branch", branch `main`, pasta `/ (root)`.

## Conectar os PDFs

1. Crie um repositório **privado**, por exemplo `repertorio-pdfs`.
2. Crie um [token fine-grained](https://github.com/settings/personal-access-tokens/new) com acesso só a esse
   repositório e a permissão **Contents: Read and write**.
3. Abra o site e informe o repositório e o token.

Para usar em outro aparelho, clique em "Conectar outro aparelho" e leia o QR code ou abra o link nele.
O link contém o token, então trate como uma senha.

O token fica no `localStorage` do navegador. Nunca coloque o token no código.

## Rodar localmente

    python3 -m http.server 8000

Abra http://localhost:8000.

## Limites

- Cada PDF pode ter até 35 MB.
- PDFs protegidos com senha não são aceitos.
- Apagar uma música tira da lista, mas ela continua no histórico do Git.
