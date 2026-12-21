; Textos do instalador (assistente do electron-builder).
; Atualizações rodam em modo silencioso (/S) e não passam por nenhuma destas telas.

!macro customWelcomePage
  !insertmacro skipPageIfUpdated
  !define MUI_WELCOMEPAGE_TITLE "Bem-vindo ao MyScreen"
  !define MUI_WELCOMEPAGE_TITLE_3LINES
  !define MUI_WELCOMEPAGE_TEXT "Compartilhe a tela, o som do sistema e a câmera com quem está na mesma sala.$\r$\n$\r$\nA instalação leva alguns segundos e não pede permissão de administrador.$\r$\n$\r$\nClique em Próximo para continuar."
  !insertmacro MUI_PAGE_WELCOME
!macroend

!define MUI_FINISHPAGE_TITLE "Tudo pronto"
!define MUI_FINISHPAGE_TITLE_3LINES
!define MUI_FINISHPAGE_TEXT "O MyScreen foi instalado. As próximas versões se instalam sozinhas, direto pelo app."
!define MUI_FINISHPAGE_RUN_TEXT "Abrir o MyScreen agora"

; O serviço "MyScreen UAC" (instalado quando alguém libera os avisos do UAC) roda
; como SYSTEM e fica fora da pasta do app: sem isto, sobrava depois de desinstalar.
; Só na desinstalação de verdade; a atualização também passa por aqui. Em modo
; silencioso não há a quem pedir o administrador, e o serviço fica.
!macro customUnInstall
  ${ifNot} ${isUpdated}
    ReadRegStr $R0 HKLM "SYSTEM\CurrentControlSet\Services\MyScreenUac" "ImagePath"
    ${if} $R0 != ""
      MessageBox MB_YESNO|MB_ICONQUESTION "O MyScreen instalou um serviço do Windows (MyScreen UAC) para o controle remoto responder a avisos de administrador.$\r$\n$\r$\nRemover o serviço também? O Windows vai pedir sua confirmação." /SD IDNO IDNO keepUacService
      ExecShellWait "runas" "$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" "-NoLogo -NoProfile -NonInteractive -Command $\"Stop-Service MyScreenUac -Force; sc.exe delete MyScreenUac; Start-Sleep 1; Remove-Item -Recurse -Force -LiteralPath '$PROGRAMFILES64\MyScreen UAC'$\"" SW_HIDE
      keepUacService:
    ${endIf}
  ${endIf}
!macroend
