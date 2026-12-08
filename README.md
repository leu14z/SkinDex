# SkinDex

Editor web gratuito e open source para criação e edição de skins e sprites de Pixelmon direto no navegador, sem necessidade de conta ou instalação pesada.

## Para que serve

O projeto reúne em um único lugar as três peças principais de uma skin customizada no Pixelmon:

- **Textura 3D / 2D (`texture.png`)** com pintura direta em cima do modelo `.bmd` e sincronização instantânea no mapa UV.
- **Camada emissiva (`emissive.png`)** com prévia em modo escuro para testar detalhes que brilham à noite.
- **Editor de Sprite (`sprite.png`)** integrado com a mesma paleta de cores da skin.

Ao finalizar, o estúdio empacota tudo pronto em `.zip` junto com a paleta em JSON, além de permitir abrir modelos `.bmd`, imagens `.png` soltas ou ler um `.jar` / `.zip` local do mod diretamente no navegador.

## Por que foi feito e no que ajuda

Criar skins para Pixelmon normalmente exige alternar toda hora entre editores de imagem 2D, modeladores e o próprio jogo só para descobrir onde cada região UV encaixa no modelo 3D. Este projeto nasceu para tornar esse processo rápido e visual: o criador escolhe o Pokémon (ou carrega um `.bmd` avulso), pinta direto na malha 3D girando a câmera em tempo real e já sai com textura, emissive e sprite prontos no mesmo fluxo.

## Contribuições

O projeto é aberto para a comunidade. Quem quiser contribuir — seja corrigindo bugs, adicionando novas ferramentas de pintura, melhorando a interface ou ajudando a completar modelos e formas que ainda faltam no catálogo — sinta-se à vontade para abrir uma *issue* ou enviar um *pull request*.

Desenvolvido por **leu14z** · Licença [MIT](LICENSE)
