# MyScreen para Android

O MyScreen no celular e no tablet, nas mesmas salas do site e do app de Windows. Android 10 ou mais novo.

A interface é **a mesma do app de Windows** (`app/src/renderer`), adaptada ao toque; o que muda é quem está
embaixo dela. No Windows, `window.myscreen` é cumprido pelo Electron; aqui, por `app/src/mobile` (TypeScript)
e por `mobile/android` (Kotlin).

**[Baixar o APK](https://github.com/riique/MyScreen/releases/latest/download/MyScreen-Android.apk)** · também em cada
[release](https://github.com/riique/MyScreen/releases/latest) do GitHub.

```
app/src/renderer ─ window.myscreen ─ app/src/mobile ─ Bridge.kt ─ Android
```

## O que ele faz

| No Windows | No Android |
| :--- | :--- |
| Mexer na tela de outra pessoa | Pelos dedos: toque direto ou touchpad, dois dedos rolam, pinça aproxima, teclado do aparelho com Ctrl/Alt/Win/F1–F12, colar texto, imagem e arquivos. Teclado físico do tablet vai direto. |
| Ser controlado | Toque, arrasto, texto e atalhos pelo serviço de acessibilidade, com "Permitir", "Parar" no topo e na notificação, senha de acesso direto |
| Tela e som do sistema | Tela inteira ou um app só (Android 14+), com o som do aparelho, sem a voz da chamada |
| Janelas separadas e flutuantes | Flutuantes sobre qualquer app, quantas quiser |
| Gravação | MP4 em `Filmes/MyScreen` |
| Bandeja, miniatura e atalhos globais | Notificação da chamada: microfone, câmera, parar a tela, parar o controle, sair |
| Atualização automática | Pelas releases `android-vX.Y.Z` do GitHub; o Android sempre pede confirmação |

Quem controla um Android do Windows usa o botão direito como Voltar, o do meio como Início e o lateral como
Recentes; as versões novas do app de Windows mostram os três na barra.

### O que o Android não deixa

- **Ligar o controle sozinho.** Só a pessoa liga o serviço, em Acessibilidade. App instalado fora da loja
  precisa antes de "Permitir configurações restritas" (Android 13+). O app explica o passo a passo.
- **Som de todo app.** Cada app pode recusar a captura do próprio som; chamadas de outros apps e alguns
  serviços de música recusam, e deles chega silêncio.
- **Telas protegidas** (bancos, senhas, filmes) aparecem pretas para quem assiste.
- **A tela de bloqueio** não pode ser controlada: bloquear encerra o controle.
- **UAC e janelas de administrador** só existem no Windows; do celular dá para pedi-los a um PC.

iPhone e iPad não entram aqui: a Apple não permite que um app toque ou digite em outro.

## Segurança do controle

A decisão é do mesmo `RemoteGate` do Windows (sessão, identidade, limites, pausa). O `ControlService.kt` tem
duas travas próprias, fora da interface: nada entra sem sessão, e nada toca nem digita numa janela do
MyScreen, para quem controla não se dar permissões. "Parar" vale ao encostar o dedo, porque um gesto remoto
em andamento cancelaria o toque da pessoa.

## A tela no ar

O WebView não tem `getDisplayMedia`. O `FrameReader.kt` faz a placa de vídeo reduzir e converter a tela para
NV12 e entrega o quadro cru à interface, que o publica como trilha comum. Cru de propósito: o codificador do
WebRTC no Android só recebe quadros na memória, e passar por H.264 no meio obrigava a decodificar e ler tudo de
volta (medido no emulador: 4 vezes menos quadros por segundo e 4 vezes mais atraso). No máximo dois quadros
viajam por vez, para o aparelho lento perder quadros em vez de acumular atraso. Os lados são múltiplos de 32:
fora disso o codificador por hardware corta a borda.

Com outro app na frente, os vídeos dos outros param de chegar (menos o de janela flutuante e o de gravação).

## O som da chamada

Com o microfone aberto, o fone (com fio, USB ou Bluetooth) assume a chamada ao ser conectado, e o alto-falante
volta ao ser retirado. No Android 12 ou mais novo quem faz isso é o `CallAudio.kt`: o WebView escolhe o aparelho
uma vez só, ao abrir o microfone, e não confere se o canal de voz do Bluetooth abriu. Num fone que
só tem canal de música, ou cujo canal de voz não abre, o som sai pelo de música e o microfone é o do aparelho. A escolha manual fica em Configurações de mídia. Cada troca vai para o
registro do app.

## Leveza na chamada

O aparelho codifica a câmera e a tela e decodifica o vídeo de todos ao mesmo tempo. Por isso, na chamada, só no
Android: a câmera vai em 540p a 24 FPS (720p a 30 no Windows), os vídeos recebidos chegam a no máximo 30 FPS, os
quadros pequenos pedem a camada leve, o visor fica em 60 Hz e o fundo animado do tema para.

## Desenvolver

Precisa do JDK 21 e do Android SDK (`ANDROID_HOME`, ou `sdk.dir` em `mobile/android/local.properties`).

```bash
cd app && npm install && npm run build:mobile      # a interface, para dentro do projeto Android
cd ../mobile/android && ./gradlew :app:assembleDebug
```

O APK de depuração instala ao lado do normal (`app.myscreen.mobile.debug`) e abre em `chrome://inspect`.
`adb shell am force-stop` (e o "Forçar parada") desliga o serviço de acessibilidade: é do Android.

## Publicar

1. Suba `myscreen.version` em `mobile/android/gradle.properties` e dê push no `main`.
2. O GitHub Actions testa, assina e cria a release `android-vX.Y.Z` com o APK. É nela que o app instalado
   procura versão nova.
3. O mesmo APK entra na release mais recente do Windows como `MyScreen-Android.apk`, e as próximas do Windows
   já nascem com ele: a página de download é uma só, e o link acima não muda.

A assinatura fica fora do git: `mobile/android/myscreen.jks` e `keystore.properties` neste PC, e os segredos
`MYSCREEN_KEYSTORE_BASE64` e `MYSCREEN_KEYSTORE_PASSWORD` no repositório.

> **Guarde uma cópia dos dois arquivos.** O Android só atualiza um app por cima de outro assinado com a mesma
> chave. Perdê-la obriga todo mundo a desinstalar e instalar de novo.
